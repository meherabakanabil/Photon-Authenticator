import { createId, HASH_FUNCTIONS, OTP_TYPES } from "./constants.js";

export function createAccount(input = {}, order = 0) {
  const timestamp = Date.now();
  const type = OTP_TYPES.includes(input.type) ? input.type : "TOTP";
  const hashFunction = HASH_FUNCTIONS.includes(input.hashFunction) ? input.hashFunction : "SHA1";
  return {
    id: input.id || createId("acct"),
    name: normalizeText(input.name),
    issuer: normalizeText(input.issuer),
    url: normalizeText(input.url),
    groupId: input.groupId || "",
    note: normalizeText(input.note),
    secret: normalizeText(input.secret).replace(/\s+/g, ""),
    type,
    hashFunction,
    period: clampInteger(input.period, 30, 5, 300),
    digits: clampInteger(input.digits, type === "Steam" ? 5 : 6, 4, 10),
    usageCount: clampInteger(input.usageCount, 0, 0, Number.MAX_SAFE_INTEGER),
    counter: clampInteger(input.counter, input.usageCount || 0, 0, Number.MAX_SAFE_INTEGER),
    lastUsed: input.lastUsed || 0,
    createdAt: input.createdAt || timestamp,
    updatedAt: input.updatedAt || timestamp,
    icon: normalizeIcon(input.icon),
    customOrder: normalizeCustomOrder(input.customOrder, order)
  };
}

export function createTrashItem(input = {}, order = 0) {
  const deletedAt = Number(input.deletedAt);
  return {
    ...createAccount(input, order),
    deletedAt: Number.isFinite(deletedAt) && deletedAt > 0 ? deletedAt : Date.now()
  };
}

export function createGroup(input = {}, order = 0) {
  const timestamp = Date.now();
  return {
    id: input.id || createId("grp"),
    name: normalizeText(input.name) || "New group",
    createdAt: input.createdAt || timestamp,
    updatedAt: input.updatedAt || timestamp,
    customOrder: normalizeCustomOrder(input.customOrder, order)
  };
}

export function nextAccountCustomOrder(accounts = []) {
  const highest = accounts.reduce((highestOrder, account) => (
    Math.max(highestOrder, normalizeCustomOrder(account.customOrder, -1))
  ), -1) + 1;
  return Math.max(highest, Date.now());
}

export function sanitizeAccountPatch(patch = {}) {
  const clean = { ...patch, updatedAt: Date.now() };
  if ("secret" in clean) clean.secret = normalizeText(clean.secret).replace(/\s+/g, "");
  if ("period" in clean) clean.period = clampInteger(clean.period, 30, 5, 300);
  if ("digits" in clean) clean.digits = clampInteger(clean.digits, 6, 4, 10);
  if ("usageCount" in clean) clean.usageCount = clampInteger(clean.usageCount, 0, 0, Number.MAX_SAFE_INTEGER);
  if ("counter" in clean) clean.counter = clampInteger(clean.counter, 0, 0, Number.MAX_SAFE_INTEGER);
  if ("icon" in clean) clean.icon = normalizeIcon(clean.icon);
  return clean;
}

export function accountDuplicateKey(account) {
  return [
    normalizeText(account.issuer).toLowerCase(),
    normalizeText(account.name).toLowerCase(),
    normalizeText(account.secret).replace(/\s+/g, "").toUpperCase()
  ].join("|");
}

export function getGroupName(groups, groupId) {
  if (!groupId) return "Ungrouped";
  return groups.find((group) => group.id === groupId)?.name || "Unknown group";
}

function normalizeText(value) {
  return String(value ?? "").trim();
}

function normalizeIcon(icon) {
  if (!icon) return { type: "none", data: "" };
  if (typeof icon === "string") return { type: "custom", data: normalizeIconData(icon) };
  if (icon.type === "generated") {
    return {
      type: "generated",
      color: normalizeIconColor(icon.color),
      data: ""
    };
  }
  return {
    type: icon.type === "custom" ? "custom" : "none",
    data: normalizeIconData(icon.data),
    color: icon.type === "custom" ? normalizeIconColor(icon.color) : "",
    colorMode: icon.type === "custom" && (icon.colorMode === "theme-contrast" || icon.color === "theme-contrast") ? "theme-contrast" : ""
  };
}

// Only pictures that are inside the data itself. A link would tell a website when Photon is opened.
function normalizeIconData(data) {
  return typeof data === "string" && /^data:image\/[a-z0-9.+-]+;base64,[a-z0-9+/=]*$/i.test(data) ? data : "";
}

function normalizeIconColor(color) {
  const value = String(color || "").trim();
  return /^#[0-9a-f]{6}$/i.test(value) ? value : "";
}

function normalizeCustomOrder(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function clampInteger(value, fallback, min, max) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}
