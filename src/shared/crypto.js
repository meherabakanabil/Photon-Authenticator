import { bytesToBase64, bytesToUtf8, utf8ToBytes, base64ToBytes } from "./encoding.js";

const PBKDF2_ITERATIONS = 600000;
const MAX_PBKDF2_ITERATIONS = 5000000;
const OLD_PIN_ITERATIONS = 180000;

export function randomBytes(length = 16) {
  const bytes = new Uint8Array(length);
  getCrypto().getRandomValues(bytes);
  return bytes;
}

export async function digestHex(algorithm, data) {
  const result = await getSubtle().digest(normalizeDigestAlgorithm(algorithm), toBytes(data));
  return Array.from(new Uint8Array(result), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function hmac(algorithm, keyBytes, messageBytes) {
  const key = await getSubtle().importKey(
    "raw",
    keyBytes,
    { name: "HMAC", hash: normalizeDigestAlgorithm(algorithm) },
    false,
    ["sign"]
  );
  return new Uint8Array(await getSubtle().sign("HMAC", key, messageBytes));
}

export async function deriveAesKey(password, salt, iterations = PBKDF2_ITERATIONS) {
  const baseKey = await getSubtle().importKey(
    "raw",
    utf8ToBytes(password),
    "PBKDF2",
    false,
    ["deriveKey"]
  );
  return getSubtle().deriveKey(
    {
      name: "PBKDF2",
      salt,
      iterations,
      hash: "SHA-256"
    },
    baseKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

export async function encryptJsonWithPassword(payload, password, aad = "Photon Authenticator encrypted backup") {
  if (!password || password.length < 8) {
    throw new Error("Use a backup password with at least 8 characters.");
  }
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = await deriveAesKey(password, salt);
  const encoded = utf8ToBytes(JSON.stringify(payload));
  const ciphertext = await getSubtle().encrypt(
    { name: "AES-GCM", iv, additionalData: utf8ToBytes(aad) },
    key,
    encoded
  );
  return {
    format: "photon-encrypted-backup",
    version: 1,
    kdf: "PBKDF2-SHA256",
    iterations: PBKDF2_ITERATIONS,
    cipher: "AES-256-GCM",
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    aad,
    ciphertext: bytesToBase64(new Uint8Array(ciphertext)),
    createdAt: new Date().toISOString()
  };
}

export async function decryptJsonWithPassword(envelope, password) {
  if (envelope?.format !== "photon-encrypted-backup") {
    throw new Error("This is not a Photon encrypted backup.");
  }
  const salt = base64ToBytes(envelope.salt);
  const iv = base64ToBytes(envelope.iv);
  const ciphertext = base64ToBytes(envelope.ciphertext);
  // A damaged file must not be able to ask for an endless calculation.
  const iterations = envelope.iterations || 310000;
  if (!Number.isInteger(iterations) || iterations < 1 || iterations > MAX_PBKDF2_ITERATIONS) {
    throw new Error("This backup file is damaged.");
  }
  const key = await deriveAesKey(password, salt, iterations);
  let plaintext;
  try {
    plaintext = await getSubtle().decrypt(
      {
        name: "AES-GCM",
        iv,
        additionalData: utf8ToBytes(envelope.aad || "Photon Authenticator encrypted backup")
      },
      key,
      ciphertext
    );
  } catch {
    throw new Error("That password does not open this backup.");
  }
  return JSON.parse(bytesToUtf8(new Uint8Array(plaintext)));
}

export async function deriveBits(password, salt, iterations) {
  const material = await getSubtle().importKey("raw", utf8ToBytes(password), "PBKDF2", false, ["deriveBits"]);
  return new Uint8Array(await getSubtle().deriveBits({ name: "PBKDF2", salt, iterations, hash: "SHA-256" }, material, 256));
}

// Only for PINs that were set before the PIN encrypted the vault (see lock.js).
export async function hashPin(pin, saltBase64 = "") {
  const salt = saltBase64 ? base64ToBytes(saltBase64) : randomBytes(16);
  return {
    salt: bytesToBase64(salt),
    hash: bytesToBase64(await deriveBits(pin, salt, OLD_PIN_ITERATIONS))
  };
}

export async function verifyPin(pin, saltBase64, expectedHash) {
  const next = await hashPin(pin, saltBase64);
  return constantTimeEqual(next.hash, expectedHash);
}

export function normalizeDigestAlgorithm(algorithm) {
  const value = String(algorithm || "SHA1").toUpperCase().replace("-", "");
  if (value === "SHA1") return "SHA-1";
  if (value === "SHA256") return "SHA-256";
  if (value === "SHA512") return "SHA-512";
  if (value === "SHA-1" || value === "SHA-256" || value === "SHA-512") return value;
  throw new Error("Unsupported hash function.");
}

function toBytes(data) {
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  return utf8ToBytes(data);
}

function constantTimeEqual(left, right) {
  const a = utf8ToBytes(left || "");
  const b = utf8ToBytes(right || "");
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a[i] ^ b[i];
  return diff === 0;
}

function getCrypto() {
  if (!globalThis.crypto) throw new Error("Web Crypto is unavailable in this context.");
  return globalThis.crypto;
}

function getSubtle() {
  const subtle = getCrypto().subtle;
  if (!subtle) throw new Error("Web Crypto subtle API is unavailable in this context.");
  return subtle;
}
