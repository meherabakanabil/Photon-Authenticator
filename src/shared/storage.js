import { DEFAULT_STATE, POPUP_WIDTHS, STORAGE_KEY, deepMerge, structuredCloneSafe } from "./constants.js";
import { createAccount, createGroup, nextAccountCustomOrder, sanitizeAccountPatch } from "./models.js";
import { isLocalVaultEnvelope, openLocalVault, sealLocalVault } from "./vault-crypto.js";

export async function getState() {
  const stored = await storageGet(STORAGE_KEY);
  const value = stored?.[STORAGE_KEY];
  if (!value) return normalizeState(DEFAULT_STATE);
  if (isLocalVaultEnvelope(value)) return normalizeState(await openLocalVault(value));

  const normalized = normalizeState(value);
  await storageSet({ [STORAGE_KEY]: await sealLocalVault(normalized) });
  return normalized;
}

export async function saveState(nextState) {
  const normalized = normalizeState(nextState);
  await storageSet({ [STORAGE_KEY]: await sealLocalVault(normalized) });
  return normalized;
}

export async function updateState(updater) {
  const current = await getState();
  const next = await updater(structuredCloneSafe(current));
  return saveState(next || current);
}

export async function addAccount(accountInput) {
  return updateState((state) => {
    const account = createAccount({ ...accountInput, customOrder: nextAccountCustomOrder(state.accounts) });
    state.accounts.push(account);
    return state;
  });
}

export async function updateAccount(accountId, patch) {
  return updateState((state) => {
    const index = state.accounts.findIndex((account) => account.id === accountId);
    if (index >= 0) state.accounts[index] = { ...state.accounts[index], ...sanitizeAccountPatch(patch) };
    return state;
  });
}

export async function deleteAccount(accountId) {
  return updateState((state) => {
    state.accounts = state.accounts.filter((account) => account.id !== accountId);
    return state;
  });
}

export async function addGroup(groupInput) {
  return updateState((state) => {
    state.groups.push(createGroup(groupInput, state.groups.length));
    return state;
  });
}

export async function updateGroup(groupId, patch) {
  return updateState((state) => {
    const group = state.groups.find((item) => item.id === groupId);
    if (group) Object.assign(group, patch, { updatedAt: Date.now() });
    return state;
  });
}

export async function deleteGroup(groupId) {
  return updateState((state) => {
    state.groups = state.groups.filter((group) => group.id !== groupId);
    state.accounts = state.accounts.map((account) => (
      account.groupId === groupId ? { ...account, groupId: "", updatedAt: Date.now() } : account
    ));
    return state;
  });
}

export function normalizeState(input) {
  const merged = deepMerge(DEFAULT_STATE, input || {});
  if (!Object.values(POPUP_WIDTHS).includes(merged.settings?.popupWidth?.mode)) {
    merged.settings.popupWidth.mode = POPUP_WIDTHS.DEFAULT;
  }
  merged.accounts = (merged.accounts || []).map((account, index) => createAccount(account, index));
  merged.accounts = repairNewAccountCustomOrder(merged.accounts);
  merged.groups = (merged.groups || []).map((group, index) => createGroup(group, index));
  return merged;
}

function repairNewAccountCustomOrder(accounts) {
  const repaired = [...accounts];
  let highestOrder = repaired.reduce((highest, account, index) => Math.max(highest, customOrderValue(account, index)), -1);
  const candidates = repaired
    .map((account, index) => ({ account, index }))
    .filter(({ account, index }) => {
      const createdAt = Number(account.createdAt || 0);
      const updatedAt = Number(account.updatedAt || 0);
      const order = customOrderValue(account, index);
      if (!createdAt || !updatedAt || Math.abs(updatedAt - createdAt) > 1000) return false;
      return repaired.some((other, otherIndex) => (
        Number(other.createdAt || 0) < createdAt &&
        customOrderValue(other, otherIndex) > order
      ));
    })
    .sort((first, second) => Number(first.account.createdAt || 0) - Number(second.account.createdAt || 0));

  for (const { account, index } of candidates) {
    highestOrder += 1;
    repaired[index] = { ...account, customOrder: highestOrder };
  }
  return repaired;
}

function customOrderValue(account, fallback) {
  const parsed = Number(account.customOrder);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function storageGet(key) {
  if (globalThis.chrome?.storage?.local) {
    return chrome.storage.local.get(key);
  }
  const raw = globalThis.localStorage?.getItem(key);
  return Promise.resolve({ [key]: raw ? JSON.parse(raw) : undefined });
}

function storageSet(value) {
  if (globalThis.chrome?.storage?.local) {
    return chrome.storage.local.set(value);
  }
  for (const [key, item] of Object.entries(value)) {
    globalThis.localStorage?.setItem(key, JSON.stringify(item));
  }
  return Promise.resolve();
}
