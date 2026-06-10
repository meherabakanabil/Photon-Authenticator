import { BACKUP_VERSION } from "./constants.js";
import { accountDuplicateKey, createAccount, createGroup, nextAccountCustomOrder } from "./models.js";
import { decryptJsonWithPassword, encryptJsonWithPassword } from "./crypto.js";
import { normalizeState } from "./storage.js";

export function createPlainBackup(state) {
  const normalized = normalizeState(state);
  return {
    format: "photon-backup",
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    data: normalized
  };
}

export async function createEncryptedBackup(state, password) {
  return encryptJsonWithPassword(createPlainBackup(state), password);
}

export async function parseBackupFile(text, password = "") {
  const parsed = JSON.parse(text);
  if (parsed?.format === "photon-encrypted-backup") {
    if (!password) throw new Error("Enter the backup password to decrypt this file.");
    return decryptJsonWithPassword(parsed, password);
  }
  return parsed;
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
    return normalizeState(preview.incoming);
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
  return `photon-authenticator-${stamp}.json${encrypted ? ".enc" : ""}`;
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
