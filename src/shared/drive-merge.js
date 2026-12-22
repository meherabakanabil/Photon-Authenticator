import { accountDuplicateKey, createAccount, createGroup, createTrashItem } from "./models.js";

// Merges this device's vault with the Google Drive copy.
//
// Losing a 2FA secret is far worse than seeing a deleted one come back, so an account is only
// ever removed when a deletion was recorded for it ("deleted" maps an id to the time). An
// account that is simply missing from one side is always added back.
//
// An account in the trash is an account with a deletedAt time. Moving it in or out of the trash is
// an edit like any other. A deletion is recorded only once it has left the trash for good.
//
// - base: what this device had right after its last sync, or null on the first one.
// - stale: the local vault was saved from an old copy, so "missing locally" means nothing.

const DELETION_MEMORY_MS = 365 * 24 * 60 * 60 * 1000;

export function mergeVaults({ local, remote, base = null, deleted = {}, stale = false, now = Date.now() }) {
  const incoming = remote || { accounts: [], groups: [], deleted: {} };
  const localAccounts = [...local.accounts, ...(local.trash || [])].map((account) => ({ ...account }));
  const incomingAccounts = [...incoming.accounts, ...(incoming.trash || [])];
  const localGroups = local.groups.map((group) => ({ ...group }));
  const deletions = mergeDeletions(incoming.deleted, deleted);

  if (base && !stale) {
    recordDeletions(deletions, base.accounts, localAccounts, now, incomingAccounts);
    recordDeletions(deletions, base.groups, localGroups, now);
  }
  for (const [items, known] of [[localAccounts, base?.accounts], [localGroups, base?.groups]]) {
    for (const item of items) {
      if (!deletions[item.id]) continue;
      // First sync: never delete what this device already had. Later: an account that was
      // deleted and is back again was restored on purpose. So was one that has left the trash
      // here while another device deleted it for good.
      const restoredHere = base && !stale && (known?.[item.id]
        ? known[item.id].deletedAt && !item.deletedAt
        : deleted[item.id]);
      if (!base || restoredHere) {
        delete deletions[item.id];
        item.updatedAt = now;
      }
    }
  }

  const groupIds = matchByKey(localGroups, incoming.groups, (group) => group.name.toLowerCase());
  for (const group of localGroups) group.id = groupIds.get(group.id) || group.id;
  for (const account of localAccounts) account.groupId = groupIds.get(account.groupId) || account.groupId;
  const accountIds = matchByKey(localAccounts, incomingAccounts, accountDuplicateKey);
  for (const account of localAccounts) account.id = accountIds.get(account.id) || account.id;

  const groups = mergeItems(localGroups, incoming.groups, base?.groups, deletions, pickEdited);
  const accounts = mergeItems(localAccounts, incomingAccounts, base?.accounts, deletions, mergeAccount);
  const knownGroups = new Set(groups.map((group) => group.id));
  for (const account of accounts) {
    if (account.groupId && !knownGroups.has(account.groupId)) account.groupId = "";
  }

  return {
    accounts: accounts.filter((account) => !account.deletedAt),
    trash: accounts.filter((account) => account.deletedAt),
    groups,
    deleted: deletions
  };
}

// What this device remembers about a finished sync, to notice later changes.
export function describeVault({ accounts, groups, trash = [] }) {
  const describe = (items) => Object.fromEntries(items.map((item) => [item.id, {
    updatedAt: item.updatedAt,
    deletedAt: item.deletedAt || 0,
    content: contentOf(item),
    customOrder: item.customOrder,
    counter: item.counter,
    usageCount: item.usageCount
  }]));
  return { accounts: describe([...accounts, ...trash]), groups: describe(groups) };
}

export function isSameVault(first, second) {
  return canonical(first) === canonical(second);
}

// The file could have been changed by something other than Photon, so check every field.
export function cleanRemoteVault(data) {
  const cleanAccounts = (items, create) => uniqueById((Array.isArray(items) ? items : [])
    .filter((account) => account && typeof account.id === "string" && account.id && account.secret)
    .map((account) => create({
      ...account,
      createdAt: positiveNumber(account.createdAt),
      updatedAt: positiveNumber(account.updatedAt) || 1,
      lastUsed: positiveNumber(account.lastUsed),
      groupId: typeof account.groupId === "string" ? account.groupId : "",
      icon: isImageIcon(account.icon) ? account.icon : undefined
    })));
  const accounts = cleanAccounts(data?.accounts, createAccount);
  const inUse = new Set(accounts.map((account) => account.id));
  const trash = cleanAccounts(data?.trash, createTrashItem).filter((item) => !inUse.has(item.id));
  const groups = (Array.isArray(data?.groups) ? data.groups : [])
    .filter((group) => group && typeof group.id === "string" && group.id && group.name)
    .map((group, index) => createGroup({
      ...group,
      createdAt: positiveNumber(group.createdAt),
      updatedAt: positiveNumber(group.updatedAt) || 1
    }, index));
  const deleted = Object.create(null);
  if (data?.deleted && typeof data.deleted === "object") {
    for (const [id, time] of Object.entries(data.deleted)) {
      if (positiveNumber(time)) deleted[id] = positiveNumber(time);
    }
  }
  return { accounts, trash, groups: uniqueById(groups), deleted };
}

export function pruneDeletions(deleted, now = Date.now()) {
  return Object.fromEntries(Object.entries(deleted).filter(([, time]) => now - time < DELETION_MEMORY_MS));
}

function mergeDeletions(first = {}, second = {}) {
  const merged = { ...first };
  for (const [id, time] of Object.entries(second)) merged[id] = Math.max(merged[id] || 0, time);
  return merged;
}

function recordDeletions(deletions, known = {}, items, now, remoteItems = []) {
  const present = new Set(items.map((item) => item.id));
  const inUseElsewhere = new Set(remoteItems.filter((item) => !item.deletedAt).map((item) => item.id));
  for (const [id, entry] of Object.entries(known)) {
    // Taken out of the trash on another device before this one emptied it: keep it.
    if (entry.deletedAt && inUseElsewhere.has(id)) continue;
    if (!present.has(id)) deletions[id] = Math.max(deletions[id] || 0, now, Number(entry.updatedAt || 0) + 1);
  }
}

// The same account added separately on two devices has two ids. Use the one already in Drive.
// Accounts in the trash are left out: one added again must not follow its old copy there.
function matchByKey(localItems, remoteItems, keyOf) {
  const localIds = new Set(localItems.map((item) => item.id));
  const remoteIds = new Set(remoteItems.map((item) => item.id));
  const available = new Map();
  for (const item of remoteItems) {
    if (!item.deletedAt && !localIds.has(item.id) && !available.has(keyOf(item))) available.set(keyOf(item), item.id);
  }
  const renamed = new Map();
  for (const item of localItems) {
    const key = keyOf(item);
    if (item.deletedAt || remoteIds.has(item.id) || !available.has(key)) continue;
    renamed.set(item.id, available.get(key));
    available.delete(key);
  }
  return renamed;
}

function mergeItems(localItems, remoteItems, base = {}, deletions, combine) {
  const remoteById = new Map(remoteItems.map((item) => [item.id, item]));
  const merged = [];
  for (const item of localItems) {
    const other = remoteById.get(item.id);
    remoteById.delete(item.id);
    merged.push(other ? combine(item, other, base[item.id]) : item);
  }
  merged.push(...remoteById.values());
  return merged.filter((item) => {
    if (!deletions[item.id]) return true;
    if (deletions[item.id] >= item.updatedAt) return false;
    delete deletions[item.id];
    return true;
  }).map((item) => ({ ...item }));
}

// The side that was edited since the last sync wins. If both were, the latest edit does.
// Copying a code or moving a card also changes updatedAt, so the time alone would not do:
// using an account on one device could undo a rename made on another.
function pickEdited(local, remote, known) {
  const edited = known && known.content === contentOf(local) ? remote
    : known && known.content === contentOf(remote) ? local
      : remote.updatedAt > local.updatedAt ? remote : local;
  return { ...edited, updatedAt: Math.max(local.updatedAt, remote.updatedAt) };
}

function mergeAccount(local, remote, known) {
  const newer = remote.updatedAt > local.updatedAt ? remote : local;
  // With no earlier sync to compare with, an account in use stays out of the trash.
  const onlyOneInTrash = Boolean(local.deletedAt) !== Boolean(remote.deletedAt);
  const picked = !known && onlyOneInTrash
    ? { ...(local.deletedAt ? remote : local), updatedAt: newer.updatedAt }
    : pickEdited(local, remote, known);
  const merged = {
    ...picked,
    lastUsed: Math.max(local.lastUsed || 0, remote.lastUsed || 0),
    customOrder: newer.customOrder
  };
  for (const field of ["counter", "usageCount"]) {
    if (local[field] === known?.[field]) merged[field] = remote[field];
    else if (remote[field] === known?.[field]) merged[field] = local[field];
    else merged[field] = Math.max(local[field], remote[field]);
  }
  if (local.customOrder === known?.customOrder) merged.customOrder = remote.customOrder;
  else if (remote.customOrder === known?.customOrder) merged.customOrder = local.customOrder;
  return merged;
}

// What the user typed or chose, without the values that change by using or moving an account.
function contentOf(item) {
  const { updatedAt, lastUsed, counter, usageCount, customOrder, ...content } = item;
  return JSON.stringify(sortKeys(content));
}

function canonical({ accounts = [], groups = [], trash = [], deleted = {} }) {
  const byId = (first, second) => (first.id < second.id ? -1 : 1);
  return JSON.stringify([
    [...accounts].sort(byId).map(sortKeys),
    [...trash].sort(byId).map(sortKeys),
    [...groups].sort(byId).map(sortKeys),
    sortKeys(deleted)
  ]);
}

function sortKeys(value) {
  if (!value || typeof value !== "object") return value;
  return Object.keys(value).sort().map((key) => [key, sortKeys(value[key])]);
}

function uniqueById(items) {
  return [...new Map(items.map((item) => [item.id, item])).values()];
}

function positiveNumber(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function isImageIcon(icon) {
  if (!icon || typeof icon !== "object") return false;
  return icon.type !== "custom" || /^data:image\//i.test(String(icon.data || ""));
}
