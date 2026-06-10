const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const STEAM_ALPHABET = "23456789BCDFGHJKMNPQRTVWXY";

export function normalizeBase32(secret) {
  return String(secret || "").toUpperCase().replace(/[\s=-]/g, "");
}

export function isLikelyBase32(secret) {
  const clean = normalizeBase32(secret);
  return clean.length > 0 && /^[A-Z2-7]+$/.test(clean);
}

export function base32ToBytes(secret) {
  const clean = normalizeBase32(secret);
  if (!clean) throw new Error("Secret is required.");
  let bits = "";
  for (const char of clean) {
    const value = BASE32_ALPHABET.indexOf(char);
    if (value === -1) throw new Error("Secret must be valid Base32 characters A-Z and 2-7.");
    bits += value.toString(2).padStart(5, "0");
  }
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    bytes.push(Number.parseInt(bits.slice(i, i + 8), 2));
  }
  return new Uint8Array(bytes);
}

export function bytesToBase32(bytes) {
  let bits = "";
  for (const byte of bytes) bits += byte.toString(2).padStart(8, "0");
  let output = "";
  for (let i = 0; i < bits.length; i += 5) {
    const chunk = bits.slice(i, i + 5).padEnd(5, "0");
    output += BASE32_ALPHABET[Number.parseInt(chunk, 2)];
  }
  return output;
}

export function base64ToBytes(value) {
  const normalized = String(value || "").trim();
  if (!normalized) throw new Error("Secret is required.");
  if (typeof atob === "function") {
    const binary = atob(normalized);
    return Uint8Array.from(binary, (char) => char.charCodeAt(0));
  }
  return Uint8Array.from(Buffer.from(normalized, "base64"));
}

export function bytesToBase64(bytes) {
  if (typeof btoa === "function") {
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return btoa(binary);
  }
  return Buffer.from(bytes).toString("base64");
}

export function utf8ToBytes(text) {
  return new TextEncoder().encode(String(text ?? ""));
}

export function bytesToUtf8(bytes) {
  return new TextDecoder().decode(bytes);
}

export function hexToBytes(hex) {
  const clean = String(hex || "").replace(/[^a-fA-F0-9]/g, "");
  const bytes = [];
  for (let i = 0; i < clean.length; i += 2) bytes.push(Number.parseInt(clean.slice(i, i + 2), 16));
  return new Uint8Array(bytes);
}

export function bytesToHex(bytes) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function steamCodeFromBinary(binary) {
  let fullCode = binary;
  let code = "";
  for (let i = 0; i < 5; i += 1) {
    code += STEAM_ALPHABET[fullCode % STEAM_ALPHABET.length];
    fullCode = Math.floor(fullCode / STEAM_ALPHABET.length);
  }
  return code;
}
