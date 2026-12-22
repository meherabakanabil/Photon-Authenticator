import { randomBytes } from "./crypto.js";
import { cleanRemoteVault } from "./drive-merge.js";
import { base64ToBytes, bytesToBase64, bytesToUtf8, utf8ToBytes } from "./encoding.js";

// The backup file kept in Google Drive. Everything that says anything about the accounts is
// encrypted with AES-256-GCM. The password never leaves this device. Files without a password come
// from older versions: they can still be read, but are no longer written.

const FORMAT = "photon-drive-backup";
const VERSION = 1;
const AAD = "Photon Authenticator Google Drive backup v1";
const ITERATIONS = 600000;
export const MIN_DRIVE_PASSWORD_LENGTH = 8;

export class DrivePasswordNeededError extends Error {
  constructor() {
    super("This backup is protected with a password.");
    this.name = "DrivePasswordNeededError";
  }
}

export class DrivePasswordMissingError extends Error {
  constructor() {
    super("Set a backup password to start syncing. Photon encrypts your backup with it, so nobody else can read it.");
    this.name = "DrivePasswordMissingError";
  }
}

export async function createDriveKey(password) {
  if (String(password || "").length < MIN_DRIVE_PASSWORD_LENGTH) {
    throw new Error(`Use a password with at least ${MIN_DRIVE_PASSWORD_LENGTH} characters.`);
  }
  return deriveKey(password, bytesToBase64(randomBytes(16)), ITERATIONS);
}

export async function isDrivePassword(password, driveKey) {
  if (!password) return false;
  return (await deriveKey(password, driveKey.salt, driveKey.iterations)).raw === driveKey.raw;
}

export async function writeDriveFile({ accounts, groups, trash = [], deleted }, driveKey) {
  if (!driveKey) throw new DrivePasswordMissingError();
  const file = { format: FORMAT, version: VERSION, updatedAt: new Date().toISOString() };
  const data = { accounts, groups, trash, deleted };
  const iv = randomBytes(12);
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: utf8ToBytes(AAD) },
    await importKey(driveKey),
    utf8ToBytes(JSON.stringify(data))
  );
  return JSON.stringify({
    ...file,
    encrypted: true,
    kdf: "PBKDF2-SHA256",
    iterations: driveKey.iterations,
    salt: driveKey.salt,
    cipher: "AES-256-GCM",
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(ciphertext))
  });
}

// Returns the vault data and the key that opened it (null for a file without a password).
export async function readDriveFile(text, driveKeys = []) {
  const file = parseFile(text);
  if (!file.encrypted) return { data: cleanRemoteVault(file.data), key: null };
  for (const key of driveKeys) {
    if (key?.salt !== file.salt || key.iterations !== file.iterations) continue;
    const data = await decrypt(file, key);
    if (data) return { data: cleanRemoteVault(data), key };
  }
  throw new DrivePasswordNeededError();
}

export async function unlockDriveFile(text, password) {
  const file = parseFile(text);
  if (!file.encrypted) return null;
  const key = await deriveKey(password, file.salt, file.iterations);
  if (!(await decrypt(file, key))) throw new Error("That password does not open this backup.");
  return key;
}

function parseFile(text) {
  let file;
  try {
    file = JSON.parse(text);
  } catch {
    throw new Error("The backup file in Google Drive could not be read.");
  }
  if (file?.format !== FORMAT) throw new Error("The backup file in Google Drive could not be read.");
  if (file.version !== VERSION) throw new Error("This backup was made by a newer Photon. Update Photon on this device.");
  if (!file.encrypted) {
    if (!Array.isArray(file.data?.accounts)) throw new Error("The backup file in Google Drive could not be read.");
    return file;
  }
  // A damaged file must not be able to ask for a weak key or an endless calculation.
  if (!Number.isInteger(file.iterations) || file.iterations < 100000 || file.iterations > 5000000 || typeof file.salt !== "string") {
    throw new Error("The backup file in Google Drive could not be read.");
  }
  return file;
}

async function decrypt(file, key) {
  try {
    const plaintext = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: base64ToBytes(file.iv), additionalData: utf8ToBytes(AAD) },
      await importKey(key),
      base64ToBytes(file.ciphertext)
    );
    return JSON.parse(bytesToUtf8(new Uint8Array(plaintext)));
  } catch {
    return null;
  }
}

async function deriveKey(password, salt, iterations) {
  const material = await crypto.subtle.importKey("raw", utf8ToBytes(String(password)), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: base64ToBytes(salt), iterations },
    material,
    256
  );
  return { raw: bytesToBase64(new Uint8Array(bits)), salt, iterations };
}

function importKey(driveKey) {
  return crypto.subtle.importKey("raw", base64ToBytes(driveKey.raw), "AES-GCM", false, ["encrypt", "decrypt"]);
}
