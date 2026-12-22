import { canSignInToGoogle } from "../shared/browser.js";
import { createId, DRIVE_SYNC_KEY, OPEN_PANEL_KEY, STORAGE_KEY } from "../shared/constants.js";
import {
  createDriveKey, DrivePasswordMissingError, DrivePasswordNeededError, isDrivePassword, readDriveFile,
  unlockDriveFile, writeDriveFile
} from "../shared/drive-file.js";
import { describeVault, isSameVault, mergeVaults, pruneDeletions } from "../shared/drive-merge.js";
import { isGoogleSignInConfigured } from "../shared/google-config.js";
import { localGet } from "../shared/local-store.js";
import { holdKey, isLocked, VaultLockedError } from "../shared/lock.js";
import { getState, loadSealed, normalizeState, saveSealed, saveState } from "../shared/storage.js";
import { removeExpiredTrash } from "../shared/trash.js";
import {
  createBackupFile, deleteBackupFile, deleteOldVersions, downloadBackupFile, DriveError, getAccountEmail,
  getBackupFile, listBackupFiles, SignInNeededError, signIn, updateBackupFile
} from "./google-drive.js";

// Keeps this device's vault and the backup file in Google Drive the same.
// The sync record (Google session, encryption key, last sync) is stored sealed, like the vault.
// No sync can start while Photon is locked, because neither of the two can be opened then.

const ALARM_NAME = "photon-drive-sync";
const PERIODIC_MINUTES = 30;
const CHANGE_DELAY_MS = 2000;
const MIN_OPEN_INTERVAL_MS = 30000;
const MAX_ATTEMPTS = 4;

let queue = Promise.resolve();
let changeTimer = null;
let syncing = false;
let connecting = false;
let connectError = "";
let onUpdate = () => {};

export function startDriveSync({ onUpdate: listener }) {
  onUpdate = listener;
  chrome.alarms?.onAlarm?.addListener((alarm) => {
    if (alarm?.name === ALARM_NAME) syncDrive().catch(() => {});
  });
  chrome.runtime.onStartup?.addListener(() => startSchedule().then(syncDrive).catch(() => {}));
  chrome.storage?.onChanged?.addListener((changes, areaName) => {
    if (areaName === "local" && STORAGE_KEY in changes) handleVaultChange();
  });
}

// Chrome may forget alarms when the browser closes. While locked nobody can see whether sync is
// on, so the alarm is set anyway. It does nothing if sync is off.
async function startSchedule() {
  if ((await isLocked()) || (await loadRecord()).enabled) await chrome.alarms?.create?.(ALARM_NAME, { periodInMinutes: PERIODIC_MINUTES });
}

export async function getDriveStatus() {
  const record = (await isLocked()) ? emptyRecord() : await loadRecord();
  return {
    configured: isGoogleSignInConfigured(),
    supported: canSignInToGoogle(),
    enabled: record.enabled,
    email: record.email,
    lastSyncedAt: record.lastSyncedAt,
    hasPassword: Boolean(record.key),
    problem: record.problem,
    message: record.enabled ? record.message : (connectError || record.message),
    connecting,
    syncing
  };
}

// Shows Google's account chooser. The popup closes meanwhile, so all of it runs here.
export async function connectDrive() {
  if (connecting) return;
  if (!isGoogleSignInConfigured()) throw new Error("Google sign-in is not set up in this copy of Photon yet.");
  // The popup closes for the sign-in, and that may lock Photon.
  await holdKey(connect);
}

async function connect() {
  connecting = true;
  connectError = "";
  try {
    const current = await loadRecord();
    const token = await signIn({ interactive: true, email: current.enabled ? current.email : "" });
    const email = await getAccountEmail(token.value);
    await enqueue(async () => {
      const record = await loadRecord();
      const sameAccount = record.enabled && record.email === email;
      await saveRecord({ ...(sameAccount ? record : emptyRecord()), enabled: true, email, token, problem: "", message: "" });
      await startSchedule();
      await runSync();
    });
  } catch (error) {
    connectError = error.message;
    throw error;
  } finally {
    connecting = false;
    await publish();
    await reopenPopup();
  }
}

// Turning sync off leaves the file in Drive, so other devices keep syncing.
export function disconnectDrive() {
  connectError = "";
  return enqueue(() => turnOff(""));
}

export function syncDrive() {
  return enqueue(async () => {
    if (!(await isLocked()) && (await loadRecord()).enabled) await runSync();
  });
}

export async function syncDriveOnOpen() {
  if (await isLocked()) return;
  const record = await loadRecord();
  if (record.enabled && Date.now() - record.lastSyncedAt > MIN_OPEN_INTERVAL_MS) await syncDrive();
}

// Once there is a password, changing it takes the old one.
export function setDrivePassword(password, oldPassword) {
  return enqueue(async () => {
    const record = await requireRecord();
    if (record.problem === "password") throw new Error("Enter the current backup password first.");
    if (record.key && !(await isDrivePassword(oldPassword, record.key))) throw new Error("The old password is not correct.");
    const key = await createDriveKey(password);
    // The file in Drive still uses the old key until the next upload has worked.
    await saveRecord({ ...record, key, previousKey: record.key || record.previousKey, rewrite: true, purge: true });
    await runSync();
    const saved = await loadRecord();
    if (saved.enabled && saved.rewrite && saved.problem !== "password") throw new Error("The password is saved and will be used once Photon can reach Google Drive.");
  });
}

export function enterDrivePassword(password) {
  return enqueue(async () => {
    const record = await requireRecord();
    const { file } = await withToken((token) => findFile(token, record));
    if (file) {
      const key = await unlockDriveFile(await withToken((token) => downloadBackupFile(token, file.id)), password);
      if (key) await saveRecord({ ...(await loadRecord()), key, previousKey: null, rewrite: false });
    }
    await runSync();
  });
}

export function deleteDriveBackup() {
  return enqueue(async () => {
    await requireRecord();
    await withToken(async (token) => {
      for (const file of await listBackupFiles(token)) await deleteBackupFile(token, file.id);
    });
    await turnOff("");
  });
}

// One full sync. Problems are kept in the record for the popup to show, never thrown.
async function runSync() {
  syncing = true;
  await publish();
  try {
    for (let attempt = 1; ; attempt += 1) {
      const outcome = await syncOnce();
      if (outcome === "deleted") {
        await turnOff("The backup file was deleted from Google Drive, so sync was turned off. Your accounts are still on this device.");
        return;
      }
      if (outcome === "done") break;
      if (attempt >= MAX_ATTEMPTS) throw new DriveError("Your vault is changing too quickly. Photon will try again later.");
    }
  } catch (error) {
    // The lock was changed or removed during the sync. The next one starts over.
    if (error instanceof VaultLockedError) return;
    const record = await loadRecord();
    await saveRecord({ ...record, problem: problemOf(error), message: error.message || "Sync did not finish. Photon will try again later." });
  } finally {
    syncing = false;
    await publish();
  }
}

function problemOf(error) {
  if (error instanceof SignInNeededError) return "sign-in";
  if (error instanceof DrivePasswordNeededError) return "password";
  if (error instanceof DrivePasswordMissingError) return "no-password";
  return "error";
}

// Returns "done", "retry" (something changed while syncing) or "deleted".
async function syncOnce() {
  let record = await loadRecord();
  const { file, deleted, extra } = await withToken((token) => findFile(token, record));
  if (deleted) return "deleted";

  const remote = file
    ? await readDriveFile(await withToken((token) => downloadBackupFile(token, file.id)), [record.key, record.previousKey])
    : null;
  if (!record.key) throw new DrivePasswordMissingError();
  record = await loadRecord();

  const vaultBefore = await readRawVault();
  // A vault that is gone was not emptied by the user. Bring the accounts back from Drive.
  const missingVault = !vaultBefore && Object.keys(record.base?.accounts || {}).length > 0;
  const state = await getState();
  const stale = missingVault || Boolean(record.base && state.syncRevision !== record.revision);
  const merged = mergeVaults({
    local: removeExpiredTrash(state),
    remote: remote?.data,
    base: record.base,
    deleted: record.deleted,
    stale
  });
  const next = normalizeState({ ...state, accounts: merged.accounts, groups: merged.groups, trash: merged.trash });
  const contents = ({ accounts, groups, trash }) => ({ accounts, groups, trash });
  const payload = { ...contents(next), deleted: pruneDeletions(merged.deleted) };
  const localChanged = !isSameVault(contents(state), contents(next));

  let revision = record.revision;
  let vaultSeen = vaultBefore;
  if (localChanged || stale || !revision || state.syncRevision !== revision) {
    if (!isSameEnvelope(vaultBefore, await readRawVault())) return "retry";
    revision = createId("rev");
    await saveState({ ...next, syncRevision: revision });
    vaultSeen = await readRawVault();
    onUpdate({ type: "DRIVE_VAULT_CHANGED" });
  }
  await saveRecord({
    ...record,
    revision,
    base: describeVault(payload),
    deleted: payload.deleted,
    vaultSeen: envelopeId(vaultSeen)
  });

  const needsUpload = !remote || record.rewrite || !isSameVault(remote.data, payload) ||
    remote.key?.salt !== record.key.salt;
  let fileId = file?.id || "";
  if (needsUpload) {
    const content = await writeDriveFile(payload, record.key);
    if (file) {
      const latest = await withToken((token) => getBackupFile(token, file.id));
      if (!latest) return "deleted";
      if (latest.md5Checksum !== file.md5Checksum) return "retry";
      try {
        await withToken((token) => updateBackupFile(token, file.id, content));
      } catch (error) {
        if (error.status === 404) return "deleted";
        throw error;
      }
    } else {
      fileId = (await withToken((token) => createBackupFile(token, content))).id;
    }
  }
  if (extra) await withToken((token) => deleteBackupFile(token, extra));
  // Tried on every sync until it works, so no version without the password is left behind.
  const purged = record.purge && await withToken((token) => deleteOldVersions(token, fileId)).then(() => true, () => false);

  await saveRecord({
    ...(await loadRecord()),
    fileId,
    previousKey: null,
    rewrite: false,
    purge: Boolean(record.purge && !purged),
    lastSyncedAt: Date.now(),
    problem: "",
    message: ""
  });
  return "done";
}

// Every device uses the oldest file. If two devices started at the same moment, the one that
// made the newer file moves over to the older one and removes its own.
async function findFile(token, record) {
  const files = await listBackupFiles(token);
  const oldest = files[0] || null;
  if (!record.fileId) return { file: oldest };
  if (files.some((file) => file.id === record.fileId)) {
    return { file: oldest, extra: oldest.id === record.fileId ? "" : record.fileId };
  }
  const known = await getBackupFile(token, record.fileId);
  return known ? { file: known } : { deleted: true };
}

// Google sessions last an hour. Renew quietly, and once more if Google rejects the token early.
async function withToken(call) {
  let record = await loadRecord();
  if (!record.token || record.token.expiresAt < Date.now() + 60000) record = await renewToken(record);
  try {
    return await call(record.token.value);
  } catch (error) {
    if (error.status !== 401) throw error;
  }
  record = await renewToken(await loadRecord());
  try {
    return await call(record.token.value);
  } catch (error) {
    if (error.status === 401) throw new SignInNeededError();
    throw error;
  }
}

async function renewToken(record) {
  const token = await signIn({ interactive: false, email: record.email });
  if ((await getAccountEmail(token.value)) !== record.email) throw new SignInNeededError();
  const next = { ...(await loadRecord()), token };
  await saveRecord(next);
  return next;
}

function handleVaultChange() {
  clearTimeout(changeTimer);
  changeTimer = setTimeout(async () => {
    if (await isLocked()) return;
    const record = await loadRecord();
    if (!record.enabled || record.vaultSeen === envelopeId(await readRawVault())) return;
    syncDrive().catch(() => {});
  }, CHANGE_DELAY_MS);
}

async function turnOff(message) {
  await saveRecord({ ...emptyRecord(), message });
  await chrome.alarms?.clear?.(ALARM_NAME);
  await publish();
}

async function reopenPopup() {
  await chrome.storage.session?.set({ [OPEN_PANEL_KEY]: { panel: "drive", at: Date.now() } });
  try {
    await chrome.action.openPopup?.();
  } catch {
    // Older browsers cannot open the popup from here. The user sees the result next time.
  }
}

async function publish() {
  if (await isLocked()) return;
  onUpdate({ type: "DRIVE_STATUS", status: await getDriveStatus() });
}

function emptyRecord() {
  return {
    enabled: false, email: "", token: null, fileId: "", key: null, previousKey: null, rewrite: false,
    purge: false, base: null, deleted: {}, revision: "", vaultSeen: "", lastSyncedAt: 0, problem: "", message: ""
  };
}

async function requireRecord() {
  const record = await loadRecord();
  if (!record.enabled) throw new Error("Turn on Google Drive sync first.");
  return record;
}

async function loadRecord() {
  return { ...emptyRecord(), ...(await loadSealed(DRIVE_SYNC_KEY)) };
}

function saveRecord(record) {
  return saveSealed(DRIVE_SYNC_KEY, record);
}

async function readRawVault() {
  return (await localGet(STORAGE_KEY)) || null;
}

function envelopeId(envelope) {
  return envelope?.iv || "";
}

function isSameEnvelope(first, second) {
  return envelopeId(first) === envelopeId(second);
}

function enqueue(task) {
  const start = () => holdKey(task);
  const run = queue.then(start, start);
  queue = run.catch(() => {});
  return run;
}
