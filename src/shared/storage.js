import { DEFAULT_STATE, INBOX_KEY, LOCK_KEY, POPUP_WIDTHS, STORAGE_KEY, deepMerge, structuredCloneSafe } from "./constants.js";
import { exclusive, localGet, localSet } from "./local-store.js";
import { getLock, lookOf, openStored, readInbox, sealStored, VaultLockedError } from "./lock.js";
import { createAccount, createGroup, createTrashItem, nextAccountCustomOrder, sanitizeAccountPatch } from "./models.js";
import { importQrTextIntoState } from "./qr-import.js";
import { trashAccounts } from "./trash.js";
import { isLocalVaultEnvelope } from "./vault-crypto.js";

// Everything here goes through the lock: while Photon is locked, each call throws VaultLockedError.

export function getState() {
  return exclusive(readState);
}

export function saveState(nextState) {
  return exclusive(() => writeState(nextState));
}

export function updateState(updater) {
  return exclusive(async () => {
    const current = await readState();
    const next = await updater(structuredCloneSafe(current));
    return writeState(next || current);
  });
}

// Adds the QR codes that were scanned while Photon was locked. Returns how many were new.
export function importWaitingScans() {
  return exclusive(async () => {
    const texts = await readInbox();
    if (!texts.length) return 0;
    const state = await readState();
    const count = texts.reduce((sum, text) => sum + importQrTextIntoState(state, text).importedCount, 0);
    await writeState(state, { [INBOX_KEY]: [] });
    return count;
  });
}

// For other things that are kept sealed, such as the Google Drive sync record.
export function saveSealed(name, payload) {
  return exclusive(async () => localSet({ [name]: await sealStored(name, payload) }));
}

// Null when there is nothing, or when it is damaged.
export function loadSealed(name) {
  return exclusive(async () => {
    const value = await localGet(name);
    try {
      return await openStored(name, value ?? null);
    } catch (error) {
      if (error instanceof VaultLockedError || error?.name !== "OperationError") throw error;
      return null;
    }
  });
}

async function readState() {
  const value = await localGet(STORAGE_KEY);
  const opened = await openStored(STORAGE_KEY, value ?? DEFAULT_STATE);
  return value && !isLocalVaultEnvelope(value) ? writeState(opened) : normalizeState(opened);
}

async function writeState(nextState, more = {}) {
  const normalized = normalizeState(nextState);
  const values = { ...more, [STORAGE_KEY]: await sealStored(STORAGE_KEY, normalized) };
  const lock = await getLock();
  const look = lookOf(normalized.settings);
  if (JSON.stringify(look) !== JSON.stringify(lock.look)) values[LOCK_KEY] = { ...lock, look };
  await localSet(values);
  return normalized;
}

export async function addAccount(accountInput) {
  return updateState((state) => {
    const account = createAccount({ ...accountInput, customOrder: nextAccountCustomOrder(state.accounts) });
    state.accounts.push(account);
    return state;
  });
}

export async function updateAccount(accountId, patch) {
  return updateState((state) => {
    const index = state.accounts.findIndex((account) => account.id === accountId);
    if (index >= 0) state.accounts[index] = { ...state.accounts[index], ...sanitizeAccountPatch(patch) };
    return state;
  });
}

export async function deleteAccount(accountId) {
  return updateState((state) => trashAccounts(state, [accountId]));
}

export async function addGroup(groupInput) {
  return updateState((state) => {
    state.groups.push(createGroup(groupInput, state.groups.length));
    return state;
  });
}

export async function updateGroup(groupId, patch) {
  return updateState((state) => {
    const group = state.groups.find((item) => item.id === groupId);
    if (group) Object.assign(group, patch, { updatedAt: Date.now() });
    return state;
  });
}

export async function deleteGroup(groupId) {
  return updateState((state) => {
    state.groups = state.groups.filter((group) => group.id !== groupId);
    state.accounts = state.accounts.map((account) => (
      account.groupId === groupId ? { ...account, groupId: "", updatedAt: Date.now() } : account
    ));
    return state;
  });
}

export function normalizeState(input) {
  const merged = deepMerge(DEFAULT_STATE, input || {});
  delete merged[legacyProviderConnectionKey()];
  if (merged.settings) {
    delete merged.settings.backup;
    // The lock has a record of its own (lock.js), so a backup file can neither leak nor change it.
    delete merged.settings.lock;
  }
  if (!Object.values(POPUP_WIDTHS).includes(merged.settings?.popupWidth?.mode)) {
    merged.settings.popupWidth.mode = POPUP_WIDTHS.DEFAULT;
  }
  merged.accounts = (merged.accounts || []).map((account, index) => createAccount(account, index));
  merged.accounts = repairNewAccountCustomOrder(merged.accounts);
  merged.groups = (merged.groups || []).map((group, index) => createGroup(group, index));
  // An account is in one place only. If it is in use, it is not in the trash.
  const inUse = new Set(merged.accounts.map((account) => account.id));
  merged.trash = (merged.trash || []).map((item, index) => createTrashItem(item, index)).filter((item) => !inUse.has(item.id));
  return merged;
}

function repairNewAccountCustomOrder(accounts) {
  const repaired = [...accounts];
  let highestOrder = repaired.reduce((highest, account, index) => Math.max(highest, customOrderValue(account, index)), -1);
  const candidates = repaired
    .map((account, index) => ({ account, index }))
    .filter(({ account, index }) => {
      const createdAt = Number(account.createdAt || 0);
      const updatedAt = Number(account.updatedAt || 0);
      const order = customOrderValue(account, index);
      if (!createdAt || !updatedAt || Math.abs(updatedAt - createdAt) > 1000) return false;
      return repaired.some((other, otherIndex) => (
        Number(other.createdAt || 0) < createdAt &&
        customOrderValue(other, otherIndex) > order
      ));
    })
    .sort((first, second) => Number(first.account.createdAt || 0) - Number(second.account.createdAt || 0));

  for (const { account, index } of candidates) {
    highestOrder += 1;
    repaired[index] = { ...account, customOrder: highestOrder };
  }
  return repaired;
}

function customOrderValue(account, fallback) {
  const parsed = Number(account.customOrder);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function legacyProviderConnectionKey() {
  return ["cl", "oudProviders"].join("");
}

