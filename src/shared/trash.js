import { createAccount, createTrashItem } from "./models.js";

// Deleted accounts wait in state.trash. They are kept apart from state.accounts, so codes,
// search, export and import never see them.

export const TRASH_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

export function trashAccounts(state, ids, now = Date.now()) {
  const chosen = new Set(ids);
  const moved = state.accounts.filter((account) => chosen.has(account.id));
  return {
    ...state,
    accounts: state.accounts.filter((account) => !chosen.has(account.id)),
    trash: [...state.trash, ...moved.map((account) => createTrashItem({ ...account, deletedAt: now, updatedAt: later(account, now) }))]
  };
}

export function restoreFromTrash(state, ids, now = Date.now()) {
  const chosen = new Set(ids);
  const groups = new Set(state.groups.map((group) => group.id));
  const restored = state.trash.filter((item) => chosen.has(item.id)).map((item) => createAccount({
    ...item,
    groupId: groups.has(item.groupId) ? item.groupId : "",
    updatedAt: later(item, now)
  }));
  return {
    ...state,
    accounts: [...state.accounts, ...restored],
    trash: state.trash.filter((item) => !chosen.has(item.id))
  };
}

export function deleteFromTrash(state, ids) {
  const chosen = new Set(ids);
  return { ...state, trash: state.trash.filter((item) => !chosen.has(item.id)) };
}

// Returns the same object when nothing has expired.
export function removeExpiredTrash(state, now = Date.now()) {
  const kept = state.trash.filter((item) => trashDaysLeft(item, now) > 0);
  return kept.length === state.trash.length ? state : { ...state, trash: kept };
}

export function trashDaysLeft(item, now = Date.now()) {
  return Math.min(TRASH_DAYS, Math.max(0, Math.ceil((item.deletedAt + TRASH_DAYS * DAY_MS - now) / DAY_MS)));
}

function later(account, now) {
  return Math.max(now, Number(account.updatedAt || 0) + 1);
}
