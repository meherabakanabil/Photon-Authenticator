import { SORT_MODES } from "./constants.js";

export function filterAccounts(accounts, { query = "", groupId = "all", groups = [] } = {}) {
  const normalizedQuery = query.trim().toLowerCase();
  const groupNames = new Map(groups.map((group) => [group.id, group.name]));
  return accounts.filter((account) => {
    const groupMatch =
      groupId === "all" ||
      (groupId === "ungrouped" && !account.groupId) ||
      account.groupId === groupId;
    if (!groupMatch) return false;
    if (!normalizedQuery) return true;
    return [account.issuer, account.name, account.url, groupNames.get(account.groupId), account.note]
      .join(" ")
      .toLowerCase()
      .includes(normalizedQuery);
  });
}

export function sortAccounts(accounts, mode = SORT_MODES.CUSTOM) {
  const sorted = accounts.map((account, index) => ({ account, index }));
  const text = (value) => String(value || "").toLocaleLowerCase();
  if (mode === SORT_MODES.ACCOUNT_ASC) sorted.sort((a, b) => text(a.account.name).localeCompare(text(b.account.name)));
  else if (mode === SORT_MODES.ACCOUNT_DESC) sorted.sort((a, b) => text(b.account.name).localeCompare(text(a.account.name)));
  else if (mode === SORT_MODES.ISSUER_ASC) sorted.sort((a, b) => text(a.account.issuer).localeCompare(text(b.account.issuer)));
  else if (mode === SORT_MODES.ISSUER_DESC) sorted.sort((a, b) => text(b.account.issuer).localeCompare(text(a.account.issuer)));
  else sorted.sort((a, b) => customOrderValue(a.account, a.index) - customOrderValue(b.account, b.index));
  return sorted.map((item) => item.account);
}

export function getDuplicateIssuerNames(accounts) {
  const counts = new Map();
  for (const account of accounts) {
    const key = String(account.issuer || "").toLowerCase();
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return counts;
}

function customOrderValue(account, fallback) {
  const parsed = Number(account.customOrder);
  return Number.isFinite(parsed) ? parsed : fallback;
}
