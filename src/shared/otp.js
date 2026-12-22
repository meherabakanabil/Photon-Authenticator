import { hmac } from "./crypto.js";
import { base32ToBytes, base64ToBytes, isLikelyBase32, steamCodeFromBinary } from "./encoding.js";
import { md5 } from "./md5.js";

export async function generateOtp(account, options = {}) {
  const now = options.now ?? Date.now();
  const nowSeconds = Math.floor(now / 1000);
  const type = String(account.type || "TOTP");
  const period = Number(account.period || 30);
  const digits = Number(account.digits || (type === "Steam" ? 5 : 6));
  const algorithm = account.hashFunction || (type === "Yandex" ? "SHA256" : "SHA1");

  if (type === "HOTP") {
    return hotp(account.secret, Number(account.counter ?? account.usageCount ?? 0) + Number(options.stepOffset || 0), digits, algorithm);
  }

  if (type === "Steam") {
    const counter = Math.floor(nowSeconds / period) + Number(options.stepOffset || 0);
    return steamOtp(account.secret, counter);
  }

  if (type === "MOTP") {
    const counter = Math.floor(nowSeconds / period) + Number(options.stepOffset || 0);
    return motp(account.secret, counter, digits, account.motpPin || "");
  }

  const counter = Math.floor(nowSeconds / period) + Number(options.stepOffset || 0);
  const code = await hotp(account.secret, counter, digits, algorithm);
  return code;
}

export async function generateOtpPreview(account, now = Date.now()) {
  const current = await generateOtp(account, { now, stepOffset: 0 });
  const next = await generateOtp(account, { now, stepOffset: 1 });
  return {
    current,
    next,
    timeRemaining: getTimeRemaining(account.period || 30, now),
    progress: getPeriodProgress(account.period || 30, now)
  };
}

export async function hotp(secret, counter, digits = 6, algorithm = "SHA1") {
  const key = decodeOtpSecret(secret);
  const digest = await hmac(algorithm, key, counterToBytes(counter));
  const offset = digest[digest.length - 1] & 0x0f;
  const binary = (
    ((digest[offset] & 0x7f) << 24) |
    ((digest[offset + 1] & 0xff) << 16) |
    ((digest[offset + 2] & 0xff) << 8) |
    (digest[offset + 3] & 0xff)
  ) >>> 0;
  return String(binary % 10 ** digits).padStart(digits, "0");
}

export async function steamOtp(secret, counter) {
  const key = isLikelyBase32(secret) ? base32ToBytes(secret) : base64ToBytes(secret);
  const digest = await hmac("SHA1", key, counterToBytes(counter));
  const offset = digest[digest.length - 1] & 0x0f;
  const binary = (
    ((digest[offset] & 0x7f) << 24) |
    ((digest[offset + 1] & 0xff) << 16) |
    ((digest[offset + 2] & 0xff) << 8) |
    (digest[offset + 3] & 0xff)
  ) >>> 0;
  return steamCodeFromBinary(binary);
}

export function motp(secret, counter, digits = 6, pin = "") {
  const epochHex = counter.toString(16);
  return md5(`${epochHex}${secret}${pin}`).slice(0, digits).toUpperCase();
}

export function getTimeRemaining(period = 30, now = Date.now()) {
  const seconds = Math.floor(now / 1000);
  const safePeriod = Math.max(1, Number(period) || 30);
  const remainder = seconds % safePeriod;
  return remainder === 0 ? safePeriod : safePeriod - remainder;
}

export function getPeriodProgress(period = 30, now = Date.now()) {
  const seconds = Math.floor(now / 1000);
  const safePeriod = Math.max(1, Number(period) || 30);
  return (seconds % safePeriod) / safePeriod;
}

export function getNextCounter(account, now = Date.now()) {
  if (account.type === "HOTP") return Number(account.counter ?? account.usageCount ?? 0) + 1;
  return Math.floor(Math.floor(now / 1000) / Number(account.period || 30)) + 1;
}

export function validateOtpSecret(secret, type = "TOTP") {
  const clean = String(secret || "").trim();
  if (!clean) return { valid: false, message: "Secret is required." };
  if (type === "MOTP") {
    return clean.length >= 6
      ? { valid: true, message: "" }
      : { valid: false, message: "MOTP secrets should be at least 6 characters." };
  }
  if (type === "Steam" && !isLikelyBase32(clean)) {
    try {
      base64ToBytes(clean);
      return { valid: true, message: "" };
    } catch {
      return { valid: false, message: "Steam secrets must be valid Base32 or Base64." };
    }
  }
  try {
    base32ToBytes(clean);
    return { valid: true, message: "" };
  } catch (error) {
    return { valid: false, message: error.message };
  }
}

function decodeOtpSecret(secret) {
  return base32ToBytes(secret);
}

function counterToBytes(counter) {
  let value = BigInt(Math.max(0, Number(counter) || 0));
  const bytes = new Uint8Array(8);
  for (let i = 7; i >= 0; i -= 1) {
    bytes[i] = Number(value & 0xffn);
    value >>= 8n;
  }
  return bytes;
}
