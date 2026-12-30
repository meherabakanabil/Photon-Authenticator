import {
  createId, DEFAULT_SETTINGS, DRAFT_KEY, DRIVE_SYNC_KEY, INBOX_KEY, LOCK_ACTIVITY_KEY, LOCK_DURATIONS, LOCK_KEY,
  SESSION_LOCK_KEY, STORAGE_KEY
} from "./constants.js";
import { deriveBits, randomBytes, verifyPin } from "./crypto.js";
import { base64ToBytes, bytesToBase64, utf8ToBytes } from "./encoding.js";
import { exclusive, localGet, localRemove, localSet, sessionGet, sessionRemove, sessionSet } from "./local-store.js";
import { isLocalVaultEnvelope, needsUnlockKey, openLocalVault, openWithKey, sealLocalVault, sealWithKey } from "./vault-crypto.js";

// The lock is the encryption. With a PIN set, the vault is sealed with a random key, and that key
// is only stored wrapped: once with a key made from the PIN and once with one from the passkey.
// Unlocking puts it in session storage, which is in memory only. Locking removes it from there,
// and then nothing on this device can open the vault until the PIN or passkey is used again.
//
// The lock record is readable while locked. It holds no secrets: { mode, keyId, duration, look,
// pin, passkey, inbox, failures, retryAt }. Its mode is one of:
//   off     no lock, everything is sealed with the device key
//   pin     as described above
//   old     a lock from before this design: the PIN was only checked, and did not encrypt anything
//   broken  the vault needs a key, but the lock record is gone

const PIN_ITERATIONS = 1000000;
const FREE_ATTEMPTS = 4;
const FIRST_WAIT_MS = 30000;
const LONGEST_WAIT_MS = 3600000;
const MAX_INBOX_ITEMS = 20;
const SEALED_KEYS = [STORAGE_KEY, DRIVE_SYNC_KEY];

const heldKeys = new Set();

export class VaultLockedError extends Error {
  constructor() {
    super("Photon is locked. Unlock it first.");
    this.name = "VaultLockedError";
  }
}

/* ------------------------------------------------------------------ state of the lock */

export async function getLock() {
  return (await localGet(LOCK_KEY)) || findOldLock();
}

export async function getLockInfo() {
  const lock = await getLock();
  const old = lock.mode === "old" ? await openLocalVault(lock.old) : null;
  return {
    enabled: lock.mode !== "off",
    needsUpgrade: lock.mode === "old",
    hasPin: Boolean(old ? old.pinHash : lock.pin),
    hasPasskey: Boolean(old ? old.credentialId : lock.passkey),
    duration: lock.duration,
    look: lock.look
  };
}

export async function isLocked() {
  const lock = await getLock();
  return lock.mode !== "off" && !(await getSession(lock));
}

export async function requireUnlocked() {
  if (await isLocked()) throw new VaultLockedError();
}

// Null when there is no timer running.
export async function getLockRemainingMs() {
  const lock = await getLock();
  const limit = idleLimitMs(lock.duration);
  if (lock.mode === "off" || !limit || !(await getSession(lock))) return null;
  return Math.max(0, limit - (Date.now() - (await sessionGet(LOCK_ACTIVITY_KEY))));
}

export function lockVault() {
  return sessionRemove([SESSION_LOCK_KEY, LOCK_ACTIVITY_KEY, DRAFT_KEY]);
}

// Removes the key as soon as its time is over. Returns whether Photon is locked.
export async function lockIfExpired() {
  const locked = await isLocked();
  if (locked && (await sessionGet(SESSION_LOCK_KEY))) await lockVault();
  return locked;
}

// Restarts the auto-lock timer. The key has its own entry, so this can never bring one back.
export async function noteActivity() {
  if (!(await isLocked())) await sessionSet({ [LOCK_ACTIVITY_KEY]: Date.now() });
}

export function setLockDuration(duration) {
  return exclusive(async () => {
    const lock = await getLock();
    if (lock.mode !== "off" && !(await getSession(lock))) throw new VaultLockedError();
    if (!Object.values(LOCK_DURATIONS).includes(duration)) throw new Error("Unknown auto-lock time.");
    await localSet({ [LOCK_KEY]: { ...lock, duration } });
  });
}

/* ------------------------------------------------------------------ PIN */

// Sets the first PIN, or a new one. Returns whether the passkey has to be set up again.
export async function setPin(pin) {
  checkNewPin(pin);
  return exclusive(async () => {
    const lock = await getLock();
    if (lock.mode === "pin") {
      const { key } = await requireSession(lock);
      await localSet({ [LOCK_KEY]: { ...lock, pin: await wrapWithPin(key, pin), failures: 0, retryAt: 0 } });
      return { passkeyRemoved: false };
    }
    if (lock.mode !== "off") await requireSession(lock);
    return encryptWithPin(lock, pin);
  });
}

// Wrong old PINs count like wrong ones on the lock page, so they cannot be guessed here either.
export async function changePin(oldPin, pin) {
  checkNewPin(pin);
  await requireUnlocked();
  await unlockWithPin(oldPin).catch((error) => {
    throw error.message === "PIN did not match." ? new Error("The old PIN is not right.") : error;
  });
  return setPin(pin);
}

function checkNewPin(pin) {
  if (!/^\d{6,12}$/.test(pin)) throw new Error("PIN must be 6 to 12 digits.");
}
export function unlockWithPin(pin) {
  return exclusive(async () => {
    const lock = await getLock();
    if (lock.mode === "broken") throw new Error("Photon's lock data is missing, so this vault cannot be opened.");
    const wait = remainingWait(lock);
    if (wait > 0) throw new Error(`Too many wrong PINs. Try again in ${waitText(wait)}.`);

    // Counted before the check, so closing Photon during it does not give a free guess.
    const failures = (lock.failures || 0) + 1;
    await localSet({ [LOCK_KEY]: { ...lock, failures, retryAt: Date.now() + waitAfter(failures) } });

    if (lock.mode === "old") {
      const old = await openLocalVault(lock.old);
      if (!old.pinHash || !(await verifyPin(pin, old.pinSalt, old.pinHash))) throw new Error("PIN did not match.");
      return encryptWithPin(lock, pin);
    }
    const key = await unwrap(lock.pin.box, await pinKey(pin, lock.pin));
    if (!key) throw new Error("PIN did not match.");
    await localSet({ [LOCK_KEY]: { ...lock, failures: 0, retryAt: 0 } });
    await startSession(lock.keyId, key);
    return { passkeyRemoved: false };
  });
}

// Removes the PIN and the passkey. The vault goes back to being sealed with the device key.
export function removeLock() {
  return exclusive(async () => {
    const lock = await getLock();
    if (lock.mode === "off") return;
    const { key } = await requireSession(lock);
    const { values, damaged } = await reseal(key, "");
    await localSet({ ...values, [LOCK_KEY]: offLock(lock) });
    await localRemove([INBOX_KEY, ...damaged]);
    await lockVault();
  });
}

async function encryptWithPin(lock, pin) {
  const old = lock.mode === "old" ? await openLocalVault(lock.old) : null;
  const key = bytesToBase64(randomBytes(32));
  const next = {
    ...offLock(lock),
    mode: "pin",
    keyId: createId("key"),
    pin: await wrapWithPin(key, pin),
    inbox: await createInbox(key)
  };
  const { values, damaged } = await reseal("", key);
  // One write, so the vault and the lock record can never get out of step.
  await localSet({ ...values, [LOCK_KEY]: next });
  if (damaged.length) await localRemove(damaged);
  await startSession(next.keyId, key);
  return { passkeyRemoved: Boolean(old?.credentialId) };
}

async function wrapWithPin(key, pin) {
  const wrapped = { salt: bytesToBase64(randomBytes(16)), iterations: PIN_ITERATIONS };
  wrapped.box = await wrap(key, await pinKey(pin, wrapped));
  if ((await unwrap(wrapped.box, await pinKey(pin, wrapped))) !== key) throw new Error("The PIN could not be saved. Try again.");
  return wrapped;
}

async function pinKey(pin, { salt, iterations }) {
  return bytesToBase64(await deriveBits(pin, base64ToBytes(salt), iterations));
}

function waitAfter(failures) {
  if (failures <= FREE_ATTEMPTS) return 0;
  return Math.min(LONGEST_WAIT_MS, FIRST_WAIT_MS * 2 ** (failures - FREE_ATTEMPTS - 1));
}

// Never longer than the wait itself, in case the clock was set back meanwhile.
function remainingWait(lock) {
  return Math.min(waitAfter(lock.failures || 0), (lock.retryAt || 0) - Date.now());
}

function waitText(ms) {
  const seconds = Math.ceil(ms / 1000);
  if (seconds <= 60) return `${seconds} seconds`;
  return `${Math.ceil(seconds / 60)} minutes`;
}

/* ------------------------------------------------------------------ passkey */

// The passkey must hand out a secret of its own (WebAuthn PRF). Without one it could only say
// "yes, that is the user", and the key for the vault would have to be stored where anyone finds it.
export async function setUpPasskey() {
  const { mode, keyId } = await getLock();
  if (mode !== "pin") throw new Error("Set a PIN first. You need it if the passkey stops working.");
  await requireUnlocked();
  requireWebAuthn();
  const salt = randomBytes(32);
  const credential = await navigator.credentials.create({
    publicKey: {
      challenge: randomBytes(32),
      rp: { name: "Photon Authenticator" },
      user: { id: randomBytes(16), name: "photon-local-user", displayName: "Photon Authenticator" },
      pubKeyCredParams: [{ type: "public-key", alg: -7 }, { type: "public-key", alg: -257 }],
      authenticatorSelection: { authenticatorAttachment: "platform", userVerification: "required" },
      timeout: 60000,
      attestation: "none",
      extensions: { prf: { eval: { first: salt } } }
    }
  });
  const credentialId = bytesToBase64(new Uint8Array(credential.rawId));
  const results = credential.getClientExtensionResults().prf;
  let secret = results?.results?.first;
  if (!secret && results?.enabled) secret = await askPasskey(credentialId, salt);
  if (!secret) throw new Error("Passkeys on this device cannot encrypt your accounts. Your PIN still works.");

  await exclusive(async () => {
    const lock = await getLock();
    if (lock.keyId !== keyId) throw new VaultLockedError();
    const { key } = await requireSession(lock);
    const box = await wrap(key, await passkeyKey(secret));
    await localSet({ [LOCK_KEY]: { ...lock, passkey: { credentialId, salt: bytesToBase64(salt), box } } });
  });
}

export function removePasskey() {
  return exclusive(async () => {
    const lock = await getLock();
    if (lock.mode !== "pin") return;
    await requireSession(lock);
    await localSet({ [LOCK_KEY]: { ...lock, passkey: null } });
  });
}

export async function unlockWithPasskey() {
  requireWebAuthn();
  const lock = await getLock();
  if (lock.mode === "old") {
    await askPasskey((await openLocalVault(lock.old)).credentialId, randomBytes(32));
    await startSession(lock.keyId, "");
    return;
  }
  if (!lock.passkey) throw new Error("No passkey is set up.");
  const secret = await askPasskey(lock.passkey.credentialId, base64ToBytes(lock.passkey.salt));
  const key = secret && await unwrap(lock.passkey.box, await passkeyKey(secret));
  if (!key) throw new Error("This passkey could not open your vault. Use your PIN.");
  await startSession(lock.keyId, key);
}

async function askPasskey(credentialId, salt) {
  const assertion = await navigator.credentials.get({
    publicKey: {
      challenge: randomBytes(32),
      allowCredentials: [{ type: "public-key", id: base64ToBytes(credentialId) }],
      userVerification: "required",
      timeout: 60000,
      extensions: { prf: { eval: { first: salt } } }
    }
  });
  if (!assertion) throw new Error("Passkey error or operation timed out.");
  return assertion.getClientExtensionResults().prf?.results?.first || null;
}

async function passkeyKey(secret) {
  const material = await crypto.subtle.importKey("raw", secret, "HKDF", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(), info: utf8ToBytes("Photon Authenticator passkey") },
    material,
    256
  );
  return bytesToBase64(new Uint8Array(bits));
}

function requireWebAuthn() {
  if (!globalThis.PublicKeyCredential) throw new Error("Passkeys are not available on this device.");
}

/* ------------------------------------------------------------------ sealing what is stored */

// These four must run inside exclusive(). They throw VaultLockedError while Photon is locked.

export async function sealStored(name, payload) {
  return sealValue(name, payload, await requireKey(await getLock()));
}

export async function openStored(name, value) {
  return openValue(name, value, await requireKey(await getLock()));
}

// Lets a Google Drive sync that has begun finish when Photon locks meanwhile. The key stays in
// the memory of that one task, and nothing that the user can reach accepts it.
export async function holdKey(task) {
  const session = await getSession(await getLock());
  if (!session) return task();
  const held = { ...session };
  heldKeys.add(held);
  try {
    return await task();
  } finally {
    heldKeys.delete(held);
  }
}

async function requireKey(lock) {
  if (lock.mode === "off") return "";
  const found = (await getSession(lock)) || [...heldKeys].find((held) => held.keyId === lock.keyId);
  if (!found) throw new VaultLockedError();
  return found.key;
}

function sealValue(name, payload, key) {
  return key ? sealWithKey(payload, key, name) : sealLocalVault(payload);
}

async function openValue(name, value, key) {
  if (needsUnlockKey(value)) {
    if (!key) throw new Error("Photon's lock data is missing, so this vault cannot be opened.");
    return openWithKey(value, key, name);
  }
  return isLocalVaultEnvelope(value) ? openLocalVault(value) : value;
}

async function reseal(oldKey, newKey) {
  const values = {};
  const damaged = [];
  for (const name of SEALED_KEYS) {
    const value = await localGet(name);
    if (!value) continue;
    try {
      const payload = await openValue(name, value, oldKey);
      delete payload.settings?.lock;
      values[name] = await sealValue(name, payload, newKey);
    } catch (error) {
      // Sync can start over without its record. The vault is never given up.
      if (name === STORAGE_KEY) throw error;
      damaged.push(name);
    }
  }
  return { values, damaged };
}

// Wrapped twice: with the key from the PIN or passkey, and with this device's own key around it.
async function wrap(key, wrappingKey) {
  return sealLocalVault(await sealWithKey({ key }, wrappingKey, "key"));
}

async function unwrap(box, wrappingKey) {
  const inner = await openLocalVault(box);
  return openWithKey(inner, wrappingKey, "key").then((payload) => payload.key, () => null);
}

/* ------------------------------------------------------------------ session */

async function startSession(keyId, key) {
  await sessionSet({ [SESSION_LOCK_KEY]: { keyId, key }, [LOCK_ACTIVITY_KEY]: Date.now() });
}

// The session, if it belongs to this lock and its time is not over.
async function getSession(lock) {
  const session = await sessionGet(SESSION_LOCK_KEY);
  if (!session?.keyId || session.keyId !== lock.keyId) return null;
  const limit = idleLimitMs(lock.duration);
  if (!limit) return session;
  const idle = Date.now() - ((await sessionGet(LOCK_ACTIVITY_KEY)) || 0);
  // A clock that was set back must not keep Photon open.
  return idle >= -1000 && idle <= limit ? session : null;
}

async function requireSession(lock) {
  const session = await getSession(lock);
  if (!session) throw new VaultLockedError();
  return session;
}

// 0 means no timer: "immediately" locks when the popup closes, and "on browser restart" when
// the browser empties session storage.
function idleLimitMs(duration) {
  return {
    [LOCK_DURATIONS.IMMEDIATELY]: 0,
    [LOCK_DURATIONS.BROWSER_RESTART]: 0,
    [LOCK_DURATIONS.AFTER_30_SECONDS]: 30000,
    [LOCK_DURATIONS.AFTER_5_MINUTES]: 300000,
    [LOCK_DURATIONS.AFTER_15_MINUTES]: 900000
  }[duration] ?? 60000;
}

/* ------------------------------------------------------------------ inbox */

// A QR code scanned on a web page can arrive after Photon has locked. It is then sealed with a
// public key: it can be put in while locked, but only be read after unlocking.

export function addToInbox(text) {
  return exclusive(async () => {
    const lock = await getLock();
    if (lock.mode !== "pin") throw new VaultLockedError();
    const items = (await localGet(INBOX_KEY)) || [];
    if (items.length >= MAX_INBOX_ITEMS) throw new Error("Unlock Photon first, then scan again.");
    const publicKey = await crypto.subtle.importKey("raw", base64ToBytes(lock.inbox.publicKey), ECDH, false, []);
    const once = await crypto.subtle.generateKey(ECDH, true, ["deriveKey"]);
    const from = bytesToBase64(new Uint8Array(await crypto.subtle.exportKey("raw", once.publicKey)));
    const box = await sealWithKey({ text }, await sharedKey(once.privateKey, publicKey), INBOX_KEY);
    await localSet({ [INBOX_KEY]: [...items, { from, box }] });
  });
}

// Must run inside exclusive(), and needs Photon to be unlocked.
export async function readInbox() {
  const items = (await localGet(INBOX_KEY)) || [];
  if (!items.length) return [];
  const lock = await getLock();
  const { key } = await requireSession(lock);
  const { pkcs8 } = await openWithKey(lock.inbox.privateKey, key, INBOX_KEY);
  const privateKey = await crypto.subtle.importKey("pkcs8", base64ToBytes(pkcs8), ECDH, false, ["deriveKey"]);
  const texts = [];
  for (const { from, box } of items) {
    try {
      const sender = await crypto.subtle.importKey("raw", base64ToBytes(from), ECDH, false, []);
      texts.push((await openWithKey(box, await sharedKey(privateKey, sender), INBOX_KEY)).text);
    } catch {
      // A damaged scan is dropped. The code is still on the page it came from.
    }
  }
  return texts;
}

const ECDH = { name: "ECDH", namedCurve: "P-256" };

function sharedKey(privateKey, publicKey) {
  return crypto.subtle.deriveKey(
    { name: "ECDH", public: publicKey }, privateKey, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]
  );
}

async function createInbox(key) {
  const pair = await crypto.subtle.generateKey(ECDH, true, ["deriveKey"]);
  const pkcs8 = bytesToBase64(new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey)));
  return {
    publicKey: bytesToBase64(new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey))),
    privateKey: await sealWithKey({ pkcs8 }, key, INBOX_KEY)
  };
}

/* ------------------------------------------------------------------ first run */

// There is no lock record yet: this is a new install, or an update from a version that kept the
// lock inside the vault's settings.
async function findOldLock() {
  const value = await localGet(STORAGE_KEY);
  if (needsUnlockKey(value)) return { ...offLock(), mode: "broken" };
  const settings = value ? (await openValue(STORAGE_KEY, value, "")).settings : null;
  const old = settings?.lock;
  const record = offLock({ duration: old?.duration, look: lookOf(settings) });
  const credentialId = old?.biometricEnabled ? old.biometricCredentialId : "";
  if (old?.enabled && (old.pinHash || credentialId)) {
    record.mode = "old";
    record.keyId = "old";
    record.old = await sealLocalVault({ pinHash: old.pinHash, pinSalt: old.pinSalt, credentialId });
  }
  const existing = await localGet(LOCK_KEY);
  if (existing) return existing;
  await localSet({ [LOCK_KEY]: record });
  return record;
}

function offLock({ duration, look } = {}) {
  return {
    version: 1,
    mode: "off",
    keyId: "",
    duration: duration || LOCK_DURATIONS.AFTER_1_MINUTE,
    look: look || lookOf(),
    pin: null,
    passkey: null,
    inbox: null,
    failures: 0,
    retryAt: 0
  };
}

// What the lock screen needs to look like the rest of Photon.
export function lookOf(settings) {
  return {
    theme: settings?.theme || DEFAULT_SETTINGS.theme,
    popupWidth: settings?.popupWidth || DEFAULT_SETTINGS.popupWidth
  };
}
