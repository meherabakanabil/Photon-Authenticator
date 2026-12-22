import { bytesToBase64, bytesToUtf8, base64ToBytes, utf8ToBytes } from "./encoding.js";
import { randomBytes } from "./crypto.js";
import { localGet, localRemove } from "./local-store.js";

// AES-256-GCM for everything that Photon keeps on this device.
// Version 1 is sealed with the device key, which this browser profile holds and never gives out.
// Version 2 is sealed with a key that only exists after unlocking (see lock.js).

const FORMAT = "photon-local-vault";
const DEVICE_AAD = "Photon Authenticator local vault v1";
const KEY_DB_NAME = "photon-authenticator-secure-vault";
const KEY_STORE_NAME = "keys";
const KEY_ID = "local-vault-aes-gcm-v1";
const OLD_RAW_KEY = "photon:vault-key";

let deviceKeys;

export function isLocalVaultEnvelope(value) {
  return Boolean(value && typeof value === "object" && value.format === FORMAT);
}

export function needsUnlockKey(value) {
  return isLocalVaultEnvelope(value) && value.version === 2;
}

export async function sealLocalVault(payload) {
  const [key] = await getDeviceKeys();
  return { ...(await encrypt(payload, key, DEVICE_AAD)), version: 1 };
}

export async function openLocalVault(envelope) {
  if (!isLocalVaultEnvelope(envelope) || envelope.version !== 1) throw new Error("This is not a Photon local vault.");
  let failure;
  for (const key of await getDeviceKeys()) {
    try {
      return await decrypt(envelope, key, DEVICE_AAD);
    } catch (error) {
      failure = error;
    }
  }
  throw failure;
}

// The purpose is part of the seal, so one sealed value cannot be put in the place of another.
export async function sealWithKey(payload, key, purpose) {
  return { ...(await encrypt(payload, await toAesKey(key), aadFor(purpose))), version: 2 };
}

export async function openWithKey(envelope, key, purpose) {
  if (!needsUnlockKey(envelope)) throw new Error("This is not a locked Photon vault.");
  return decrypt(envelope, await toAesKey(key), aadFor(purpose));
}

async function encrypt(payload, key, aad) {
  const iv = randomBytes(12);
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: utf8ToBytes(aad) },
    key,
    utf8ToBytes(JSON.stringify(payload))
  );
  return {
    format: FORMAT,
    cipher: "AES-256-GCM",
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(ciphertext)),
    updatedAt: new Date().toISOString()
  };
}

async function decrypt(envelope, key, aad) {
  const plaintext = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: base64ToBytes(envelope.iv), additionalData: utf8ToBytes(aad) },
    key,
    base64ToBytes(envelope.ciphertext)
  );
  return JSON.parse(bytesToUtf8(new Uint8Array(plaintext)));
}

function aadFor(purpose) {
  return `Photon Authenticator v2 ${purpose}`;
}

// Takes a CryptoKey, or 32 bytes in base64.
function toAesKey(key) {
  if (typeof key !== "string") return key;
  return importAesKey(base64ToBytes(key));
}

function importAesKey(bytes) {
  return crypto.subtle.importKey("raw", bytes, "AES-GCM", false, ["encrypt", "decrypt"]);
}

function getDeviceKeys() {
  deviceKeys ||= loadDeviceKeys().catch((error) => {
    // Try again next time. Never go on with another key, because it could not open the vault.
    deviceKeys = undefined;
    throw error;
  });
  return deviceKeys;
}

// The first key seals. Any other key is only for opening.
async function loadDeviceKeys() {
  const newKey = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  if (!globalThis.indexedDB) return [newKey]; // Node, for the tests.

  // Older versions could leave a readable key in storage, next to the data that it opens.
  const oldRaw = await localGet(OLD_RAW_KEY);
  const oldKey = oldRaw ? await importAesKey(base64ToBytes(oldRaw)) : null;
  const db = await openKeyDb();
  try {
    const candidate = oldKey || newKey;
    const { key, added } = await getOrAddKey(db, candidate);
    if (oldKey && added) await localRemove(OLD_RAW_KEY);
    return oldKey && !added ? [key, oldKey] : [key];
  } finally {
    db.close();
  }
}

function openKeyDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(KEY_DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(KEY_STORE_NAME)) db.createObjectStore(KEY_STORE_NAME);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("Could not open secure vault key storage."));
    request.onblocked = () => reject(new Error("Secure vault key storage is blocked."));
  });
}

// Looks and adds in one transaction, so the popup and the service worker always get the same key.
function getOrAddKey(db, candidate) {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(KEY_STORE_NAME, "readwrite");
    const store = transaction.objectStore(KEY_STORE_NAME);
    let result;
    const request = store.get(KEY_ID);
    request.onsuccess = () => {
      result = { key: request.result || candidate, added: !request.result };
      if (result.added) store.put(candidate, KEY_ID);
    };
    const fail = () => reject(transaction.error || new Error("Could not load the secure vault key."));
    transaction.oncomplete = () => resolve(result);
    transaction.onerror = fail;
    transaction.onabort = fail;
  });
}
