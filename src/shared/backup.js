import { BACKUP_VERSION } from "./constants.js";
import { accountDuplicateKey, createAccount, createGroup, nextAccountCustomOrder } from "./models.js";
import { parseOtpAuthUrl, parseOtpEntriesFromText } from "./otpauth.js";
import { decryptJsonWithPassword, encryptJsonWithPassword } from "./crypto.js";
import { normalizeState } from "./storage.js";
import { trashAccounts } from "./trash.js";

export function createPlainBackup(state) {
  // Deleted accounts stay out of exported files.
  const { trash, ...data } = normalizeState(state);
  return {
    format: "photon-backup",
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    data
  };
}

export async function createEncryptedBackup(state, password) {
  return encryptJsonWithPassword(createPlainBackup(state), password);
}

export async function parseBackupFile(text, password = "") {
  const parsed = JSON.parse(text);
  if (parsed?.format === "photon-encrypted-backup") {
    if (!password) throw new Error("Enter the backup password to decrypt this file.");
    return stripJsonImportIcons(await decryptJsonWithPassword(parsed, password));
  }
  return normalizeJsonImportPayload(parsed, text);
}

export function previewRestoreBackup(currentState, backupPayload) {
  const payload = backupPayload?.data ? backupPayload.data : backupPayload;
  const incoming = normalizeState(payload);
  const currentKeys = new Set(currentState.accounts.map(accountDuplicateKey));
  const duplicates = incoming.accounts.filter((account) => currentKeys.has(accountDuplicateKey(account)));
  const newAccounts = incoming.accounts.filter((account) => !currentKeys.has(accountDuplicateKey(account)));
  return {
    incoming,
    accountCount: incoming.accounts.length,
    groupCount: incoming.groups.length,
    duplicateCount: duplicates.length,
    duplicates,
    newAccounts
  };
}

export function restoreBackup(currentState, backupPayload, mode = "merge") {
  const preview = previewRestoreBackup(currentState, backupPayload);
  if (mode === "replace") {
    // Accounts that the file does not have go to the trash, so replacing can be undone.
    const incomingKeys = new Set(preview.incoming.accounts.map(accountDuplicateKey));
    const removed = currentState.accounts.filter((account) => !incomingKeys.has(accountDuplicateKey(account)));
    const { trash } = trashAccounts(currentState, removed.map((account) => account.id));
    return normalizeState({ ...preview.incoming, trash });
  }
  const existingKeys = new Set(currentState.accounts.map(accountDuplicateKey));
  const nextGroups = mergeGroups(currentState.groups, preview.incoming.groups);
  const nextAccounts = [...currentState.accounts];
  for (const account of preview.incoming.accounts) {
    if (!existingKeys.has(accountDuplicateKey(account))) {
      nextAccounts.push(createAccount({
        ...account,
        customOrder: nextAccountCustomOrder(nextAccounts)
      }));
    }
  }
  return normalizeState({
    ...currentState,
    accounts: nextAccounts,
    groups: nextGroups,
    backupMetadata: {
      ...currentState.backupMetadata,
      lastRestoreAt: Date.now()
    }
  });
}

export function backupFilename(encrypted = false) {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  return `photon-authenticator-${stamp}${encrypted ? ".encrypted" : ""}.json`;
}

function mergeGroups(existing, incoming) {
  const byName = new Map(existing.map((group) => [group.name.toLowerCase(), group]));
  const result = [...existing];
  for (const group of incoming) {
    if (!byName.has(group.name.toLowerCase())) {
      result.push(createGroup(group, result.length));
    }
  }
  return result;
}

function normalizeJsonImportPayload(parsed, rawText = "") {
  if (parsed?.format === "photon-backup") return stripJsonImportIcons(parsed);
  if (parsed?.data?.accounts || parsed?.accounts) return stripJsonImportIcons(parsed);

  const otpUrls = parseOtpEntriesFromText(rawText);
  if (otpUrls.entries.length) return { accounts: otpUrls.entries, groups: [] };

  const accounts = extractJsonAccounts(parsed);
  if (accounts.length) return { accounts, groups: extractJsonGroups(parsed) };

  return parsed;
}

function extractJsonAccounts(value) {
  const accounts = [];
  const seen = new Set();

  visitJson(value, (candidate) => {
    const account = jsonEntryToAccount(candidate);
    if (!account) return;
    const key = accountDuplicateKey(account);
    if (seen.has(key)) return;
    seen.add(key);
    accounts.push(account);
  });

  return accounts;
}

function visitJson(value, onCandidate) {
  if (Array.isArray(value)) {
    for (const item of value) visitJson(item, onCandidate);
    return;
  }
  if (!value || typeof value !== "object") {
    onCandidate(value);
    return;
  }

  if (looksLikeOtpEntry(value)) {
    onCandidate(value);
    return;
  }
  for (const child of Object.values(value)) visitJson(child, onCandidate);
}

function jsonEntryToAccount(entry) {
  if (typeof entry === "string") {
    const parsed = parseOtpEntriesFromText(entry);
    return parsed.entries[0] || null;
  }
  if (!entry || typeof entry !== "object") return null;

  const embeddedOtpUrl = findEmbeddedOtpUrl(entry);
  if (embeddedOtpUrl) {
    try {
      return parseOtpAuthUrl(embeddedOtpUrl);
    } catch {
      return null;
    }
  }

  const info = entry.info && typeof entry.info === "object" ? entry.info : {};
  const otp = entry.otp && typeof entry.otp === "object" ? entry.otp : {};
  const login = entry.login && typeof entry.login === "object" ? entry.login : {};
  const secret = firstText(entry.secret, info.secret, otp.secret, entry.key, entry.sharedSecret, entry.totpSecret, entry.token);
  if (!secret) return null;

  const issuer = firstText(entry.issuer, otp.issuer, info.issuer, entry.service, entry.serviceName, entry.provider, entry.title);
  const name = firstText(entry.name, otp.account, otp.accountName, info.account, info.accountName, entry.account, entry.accountName, login.username, entry.username, entry.email, entry.label);

  return createAccount({
    id: firstText(entry.id, entry.uuid) || undefined,
    name,
    issuer,
    url: firstText(entry.url, entry.website, login.url),
    groupId: "",
    note: firstText(entry.note, entry.notes),
    secret,
    type: normalizeImportedType(firstText(entry.type, otp.type, info.type)),
    hashFunction: normalizeImportedHash(firstText(entry.hashFunction, entry.algorithm, entry.algo, otp.algorithm, info.algo)),
    period: firstNumber(entry.period, otp.period, info.period),
    digits: firstNumber(entry.digits, otp.digits, info.digits),
    counter: firstNumber(entry.counter, otp.counter, info.counter, entry.usageCount),
    usageCount: firstNumber(entry.usageCount, entry.counter, otp.counter, info.counter)
  });
}

function looksLikeOtpEntry(value) {
  if (!value || typeof value !== "object") return false;
  const info = value.info && typeof value.info === "object" ? value.info : {};
  const otp = value.otp && typeof value.otp === "object" ? value.otp : {};
  return Boolean(firstText(value.secret, info.secret, otp.secret, value.key, value.sharedSecret, value.totpSecret, value.token));
}

function findEmbeddedOtpUrl(value) {
  if (typeof value === "string") {
    return parseOtpEntriesFromText(value).entries.length ? value.match(/otpauth:\/\/[^\s"'<>]+/i)?.[0] || value : "";
  }
  if (!value || typeof value !== "object") return "";
  for (const child of Object.values(value)) {
    const found = findEmbeddedOtpUrl(child);
    if (found) return found;
  }
  return "";
}

function extractJsonGroups(parsed) {
  const groups = [];
  const source = Array.isArray(parsed?.groups) ? parsed.groups : Array.isArray(parsed?.db?.groups) ? parsed.db.groups : [];
  const seen = new Set();
  for (const group of source) {
    const name = firstText(group?.name, group?.title);
    if (!name || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    groups.push(createGroup({ id: firstText(group?.id, group?.uuid) || undefined, name }, groups.length));
  }
  return groups;
}

function firstText(...values) {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value.trim();
    if (typeof value === "number" && Number.isFinite(value)) return String(value);
  }
  return "";
}

function firstNumber(...values) {
  for (const value of values) {
    const parsed = Number.parseInt(value, 10);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

function normalizeImportedType(value) {
  const raw = String(value || "TOTP").toLowerCase();
  if (raw.includes("hotp")) return "HOTP";
  if (raw.includes("steam")) return "Steam";
  if (raw.includes("yandex")) return "Yandex";
  if (raw.includes("motp")) return "MOTP";
  return "TOTP";
}

function normalizeImportedHash(value) {
  const raw = String(value || "SHA1").toUpperCase().replace("-", "");
  return ["SHA1", "SHA256", "SHA512"].includes(raw) ? raw : "SHA1";
}

function stripJsonImportIcons(payload) {
  if (!payload || typeof payload !== "object") return payload;
  if (Array.isArray(payload)) return payload.map(stripAccountIcon);

  const clean = { ...payload };
  if (clean.data && typeof clean.data === "object") {
    clean.data = stripJsonImportIcons(clean.data);
  }
  if (Array.isArray(clean.accounts)) {
    clean.accounts = clean.accounts.map(stripAccountIcon);
  }
  return clean;
}

function stripAccountIcon(account) {
  if (!account || typeof account !== "object") return account;
  const clean = { ...account };
  delete clean.icon;
  return clean;
}
