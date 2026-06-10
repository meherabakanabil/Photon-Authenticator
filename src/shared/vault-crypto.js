import { bytesToBase64, bytesToUtf8, base64ToBytes, utf8ToBytes } from "./encoding.js";
import { randomBytes } from "./crypto.js";

const LOCAL_VAULT_FORMAT = "photon-local-vault";
const LOCAL_VAULT_AAD = "Photon Authenticator local vault v1";
const KEY_DB_NAME = "photon-authenticator-secure-vault";
const KEY_STORE_NAME = "keys";
const KEY_ID = "local-vault-aes-gcm-v1";
const FALLBACK_KEY_STORAGE = "photon:vault-key";

let keyPromise;

export function isLocalVaultEnvelope(value) {
  return Boolean(value && typeof value === "object" && value.format === LOCAL_VAULT_FORMAT);
}

export async function sealLocalVault(payload) {
  const iv = randomBytes(12);
  const key = await getLocalVaultKey();
  const plaintext = utf8ToBytes(JSON.stringify(payload));
  const ciphertext = await getSubtle().encrypt(
    { name: "AES-GCM", iv, additionalData: utf8ToBytes(LOCAL_VAULT_AAD) },
    key,
    plaintext
  );
  return {
    format: LOCAL_VAULT_FORMAT,
    version: 1,
    cipher: "AES-256-GCM",
    keyRef: "indexeddb:photon-local-vault-key",
    iv: bytesToBase64(iv),
    aad: LOCAL_VAULT_AAD,
    ciphertext: bytesToBase64(new Uint8Array(ciphertext)),
    updatedAt: new Date().toISOString()
  };
}

export async function openLocalVault(envelope) {
  if (!isLocalVaultEnvelope(envelope)) throw new Error("This is not a Photon local vault.");
  const key = await getLocalVaultKey();
  const plaintext = await getSubtle().decrypt(
    {
      name: "AES-GCM",
      iv: base64ToBytes(envelope.iv),
      additionalData: utf8ToBytes(envelope.aad || LOCAL_VAULT_AAD)
    },
    key,
    base64ToBytes(envelope.ciphertext)
  );
  return JSON.parse(bytesToUtf8(new Uint8Array(plaintext)));
}

async function getLocalVaultKey() {
  if (!keyPromise) keyPromise = loadOrCreateIndexedDbKey().catch(loadOrCreateFallbackKey);
  return keyPromise;
}

async function loadOrCreateIndexedDbKey() {
  if (!globalThis.indexedDB) throw new Error("IndexedDB is unavailable.");
  const db = await openKeyDb();
  try {
    const existing = await idbGet(db, KEY_ID);
    if (existing) return existing;
    const key = await getSubtle().generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
    await idbPut(db, KEY_ID, key);
    return key;
  } finally {
    db.close();
  }
}

async function loadOrCreateFallbackKey() {
  const stored = await readFallbackKey();
  if (stored) {
    return getSubtle().importKey("raw", base64ToBytes(stored), "AES-GCM", false, ["encrypt", "decrypt"]);
  }
  const raw = randomBytes(32);
  await writeFallbackKey(bytesToBase64(raw));
  return getSubtle().importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}

async function readFallbackKey() {
  if (globalThis.chrome?.storage?.local) {
    const result = await chrome.storage.local.get(FALLBACK_KEY_STORAGE);
    return result[FALLBACK_KEY_STORAGE] || "";
  }
  return globalThis.localStorage?.getItem(FALLBACK_KEY_STORAGE) || "";
}

async function writeFallbackKey(value) {
  if (globalThis.chrome?.storage?.local) {
    await chrome.storage.local.set({ [FALLBACK_KEY_STORAGE]: value });
    return;
  }
  globalThis.localStorage?.setItem(FALLBACK_KEY_STORAGE, value);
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

function idbGet(db, key) {
  return new Promise((resolve, reject) => {
    const request = db.transaction(KEY_STORE_NAME, "readonly").objectStore(KEY_STORE_NAME).get(key);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("Could not read the secure vault key."));
  });
}

function idbPut(db, key, value) {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(KEY_STORE_NAME, "readwrite");
    transaction.objectStore(KEY_STORE_NAME).put(value, key);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error || new Error("Could not save the secure vault key."));
    transaction.onabort = () => reject(transaction.error || new Error("Could not save the secure vault key."));
  });
}

function getSubtle() {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error("Web Crypto subtle API is unavailable in this context.");
  return subtle;
}
