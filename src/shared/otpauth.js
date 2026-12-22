import { HASH_FUNCTIONS, OTP_TYPES } from "./constants.js";
import { bytesToBase32 } from "./encoding.js";
import { createAccount } from "./models.js";

export function parseOtpAuthUrl(rawUrl) {
  const normalized = String(rawUrl || "").trim();
  if (!normalized.toLowerCase().startsWith("otpauth://")) {
    throw new Error("OTP URLs must start with otpauth://.");
  }

  const url = new URL(normalized);
  const type = normalizeType(url.hostname);
  const label = decodeURIComponent(url.pathname.replace(/^\/+/, ""));
  const labelParts = label.includes(":") ? label.split(":") : ["", label];
  const issuerFromLabel = labelParts.shift()?.trim() || "";
  const nameFromLabel = labelParts.join(":").trim();
  const params = url.searchParams;

  const secret = params.get("secret") || "";
  if (!secret) throw new Error("OTP URL is missing the secret parameter.");

  const account = createAccount({
    name: nameFromLabel || label,
    issuer: params.get("issuer") || issuerFromLabel,
    url: params.get("url") || "",
    groupId: "",
    note: "",
    secret,
    type,
    hashFunction: normalizeAlgorithm(params.get("algorithm") || params.get("hash") || (type === "Yandex" ? "SHA256" : "SHA1")),
    period: Number(params.get("period") || (type === "MOTP" ? 10 : 30)),
    digits: Number(params.get("digits") || (type === "Steam" ? 5 : type === "Yandex" ? 8 : 6)),
    counter: Number(params.get("counter") || 0),
    usageCount: Number(params.get("counter") || 0)
  });

  return account;
}

export function parseOtpEntriesFromText(text) {
  const candidates = extractOtpUrls(text);
  const entries = [];
  const errors = [];
  for (const candidate of candidates) {
    try {
      entries.push(parseOtpAuthUrl(candidate));
    } catch (error) {
      errors.push({ value: candidate, message: error.message });
    }
  }
  for (const candidate of extractOtpMigrationUrls(text)) {
    try {
      entries.push(...parseOtpMigrationUrl(candidate));
    } catch (error) {
      errors.push({ value: candidate, message: error.message });
    }
  }
  return { entries, errors };
}

export function extractOtpUrls(text) {
  const input = String(text || "");
  const urls = new Set();
  for (const line of input.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed.toLowerCase().startsWith("otpauth://")) urls.add(trimmed);
  }
  const matches = input.match(/otpauth:\/\/[^\s"'<>]+/gi) || [];
  for (const match of matches) urls.add(match.replace(/[),.;]+$/, ""));
  return [...urls];
}

export function extractOtpMigrationUrls(text) {
  const input = String(text || "");
  const urls = new Set();
  for (const line of input.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed.toLowerCase().startsWith("otpauth-migration://")) urls.add(trimmed);
  }
  const matches = input.match(/otpauth-migration:\/\/[^\s"'<>]+/gi) || [];
  for (const match of matches) urls.add(match.replace(/[),.;]+$/, ""));
  return [...urls];
}

export function parseOtpMigrationUrl(rawUrl) {
  const normalized = String(rawUrl || "").trim();
  if (!normalized.toLowerCase().startsWith("otpauth-migration://")) {
    throw new Error("OTP migration URLs must start with otpauth-migration://.");
  }

  const url = new URL(normalized);
  const data = url.searchParams.get("data");
  if (!data) throw new Error("OTP migration URL is missing the data parameter.");

  const parameters = decodeMigrationPayload(base64UrlToBytes(data));
  if (!parameters.length) throw new Error("OTP migration QR did not contain accounts.");

  return parameters.map((parameter) => createAccount({
    name: parameter.name,
    issuer: parameter.issuer,
    secret: bytesToBase32(parameter.secret),
    type: parameter.type === 1 ? "HOTP" : "TOTP",
    hashFunction: migrationAlgorithm(parameter.algorithm),
    digits: migrationDigits(parameter.digits),
    period: 30,
    counter: Number(parameter.counter || 0),
    usageCount: Number(parameter.counter || 0)
  }));
}

export function createOtpAuthUrl(account) {
  const type = {
    HOTP: "hotp",
    Steam: "steam",
    Yandex: "yandex",
    MOTP: "motp"
  }[account.type] || "totp";
  const issuer = account.issuer || "Photon";
  const label = encodeURIComponent(`${issuer}:${account.name || account.issuer || "Account"}`);
  const params = new URLSearchParams({
    secret: account.secret,
    issuer,
    algorithm: account.hashFunction || "SHA1",
    digits: String(account.digits || 6)
  });
  if (account.type === "HOTP") {
    params.set("counter", String(account.counter || account.usageCount || 0));
  } else {
    params.set("period", String(account.period || 30));
  }
  return `otpauth://${type}/${label}?${params.toString()}`;
}

function normalizeType(value) {
  const raw = String(value || "totp").toLowerCase();
  if (raw === "hotp") return "HOTP";
  if (raw === "steam") return "Steam";
  if (raw === "yandex") return "Yandex";
  if (raw === "motp") return "MOTP";
  const inferred = OTP_TYPES.find((item) => item.toLowerCase() === raw);
  return inferred || "TOTP";
}

function normalizeAlgorithm(value) {
  const compact = String(value || "SHA1").toUpperCase().replace("-", "");
  return HASH_FUNCTIONS.includes(compact) ? compact : "SHA1";
}

function decodeMigrationPayload(bytes) {
  const parameters = [];
  let offset = 0;
  while (offset < bytes.length) {
    const tag = readVarint(bytes, offset);
    offset = tag.offset;
    const fieldNumber = Math.floor(tag.value / 8);
    const wireType = tag.value % 8;
    if (fieldNumber === 1 && wireType === 2) {
      const field = readLengthDelimited(bytes, offset);
      offset = field.offset;
      const parameter = decodeMigrationOtpParameter(field.value);
      if (parameter.secret.length) parameters.push(parameter);
      continue;
    }
    offset = skipProtoField(bytes, offset, wireType);
  }
  return parameters;
}

function decodeMigrationOtpParameter(bytes) {
  const parameter = {
    secret: new Uint8Array(),
    name: "",
    issuer: "",
    algorithm: 1,
    digits: 1,
    type: 2,
    counter: 0
  };
  let offset = 0;
  while (offset < bytes.length) {
    const tag = readVarint(bytes, offset);
    offset = tag.offset;
    const fieldNumber = Math.floor(tag.value / 8);
    const wireType = tag.value % 8;

    if (wireType === 2 && fieldNumber === 1) {
      const field = readLengthDelimited(bytes, offset);
      parameter.secret = field.value;
      offset = field.offset;
      continue;
    }
    if (wireType === 2 && (fieldNumber === 2 || fieldNumber === 3)) {
      const field = readLengthDelimited(bytes, offset);
      parameter[fieldNumber === 2 ? "name" : "issuer"] = new TextDecoder().decode(field.value);
      offset = field.offset;
      continue;
    }
    if (wireType === 0 && [4, 5, 6, 7].includes(fieldNumber)) {
      const field = readVarint(bytes, offset);
      offset = field.offset;
      if (fieldNumber === 4) parameter.algorithm = field.value;
      if (fieldNumber === 5) parameter.digits = field.value;
      if (fieldNumber === 6) parameter.type = field.value;
      if (fieldNumber === 7) parameter.counter = field.value;
      continue;
    }
    offset = skipProtoField(bytes, offset, wireType);
  }
  return parameter;
}

function readVarint(bytes, offset) {
  let value = 0;
  let shift = 0;
  while (offset < bytes.length) {
    const byte = bytes[offset];
    offset += 1;
    value += (byte & 0x7f) * (2 ** shift);
    if ((byte & 0x80) === 0) return { value, offset };
    shift += 7;
  }
  throw new Error("OTP migration QR is incomplete.");
}

function readLengthDelimited(bytes, offset) {
  const length = readVarint(bytes, offset);
  const start = length.offset;
  const end = start + length.value;
  if (end > bytes.length) throw new Error("OTP migration QR is incomplete.");
  return { value: bytes.slice(start, end), offset: end };
}

function skipProtoField(bytes, offset, wireType) {
  if (wireType === 0) return readVarint(bytes, offset).offset;
  if (wireType === 1) return Math.min(bytes.length, offset + 8);
  if (wireType === 2) return readLengthDelimited(bytes, offset).offset;
  if (wireType === 5) return Math.min(bytes.length, offset + 4);
  throw new Error("OTP migration QR uses an unsupported field type.");
}

function base64UrlToBytes(value) {
  const normalized = String(value || "")
    .trim()
    .replace(/\s/g, "+")
    .replace(/-/g, "+")
    .replace(/_/g, "/");
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=");
  if (typeof atob === "function") {
    const binary = atob(padded);
    return Uint8Array.from(binary, (char) => char.charCodeAt(0));
  }
  return Uint8Array.from(Buffer.from(padded, "base64"));
}

function migrationAlgorithm(value) {
  return {
    1: "SHA1",
    2: "SHA256",
    3: "SHA512"
  }[value] || "SHA1";
}

function migrationDigits(value) {
  return value === 2 ? 8 : 6;
}
