import { HASH_FUNCTIONS, OTP_TYPES } from "./constants.js";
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
