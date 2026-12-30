export const STORAGE_KEY = "photon:vault";
export const DRIVE_SYNC_KEY = "photon:drive-sync";
export const LOCK_KEY = "photon:lock";
export const INBOX_KEY = "photon:inbox";
export const WELCOME_KEY = "photon:welcome";
// In session storage, which is in memory only.
export const SESSION_LOCK_KEY = "photon:lock-session";
export const LOCK_ACTIVITY_KEY = "photon:lock-activity";
export const SCAN_KEY = "photon:scan";
export const OPEN_PANEL_KEY = "photon:open-panel";
export const DRAFT_KEY = "photon:draft";
export const BACKUP_VERSION = 1;

export const OTP_TYPES = ["TOTP", "HOTP", "Steam", "Yandex", "MOTP"];
export const HASH_FUNCTIONS = ["SHA1", "SHA256", "SHA512"];

export const SORT_MODES = {
  CUSTOM: "custom",
  ACCOUNT_ASC: "account-asc",
  ACCOUNT_DESC: "account-desc",
  ISSUER_ASC: "issuer-asc",
  ISSUER_DESC: "issuer-desc"
};

export const ACCOUNT_NAME_DISPLAY_MODES = {
  HIDDEN: "hidden",
  NEXT_TO_ISSUER: "next-to-issuer",
  BELOW_ISSUER: "below-issuer",
  NECESSARY: "necessary"
};

export const LOCK_DURATIONS = {
  IMMEDIATELY: "immediately",
  AFTER_30_SECONDS: "after-30-seconds",
  AFTER_1_MINUTE: "after-1-minute",
  AFTER_5_MINUTES: "after-5-minutes",
  AFTER_15_MINUTES: "after-15-minutes",
  BROWSER_RESTART: "browser-restart"
};

export const POPUP_WIDTHS = {
  COMPACT: "compact",
  DEFAULT: "default",
  CUSTOM: "custom"
};

export const DEFAULT_SETTINGS = Object.freeze({
  theme: {
    mode: "system",
    accentColors: {
      light: "#13a875",
      dark: "#66e3a1",
      amoled: "#55f29b"
    }
  },
  accountNameDisplayMode: ACCOUNT_NAME_DISPLAY_MODES.NEXT_TO_ISSUER,
  popupWidth: {
    mode: POPUP_WIDTHS.DEFAULT,
    custom: 460
  },
  sortMode: SORT_MODES.CUSTOM,
  hideCodesByDefault: false,
  enableClickHoldReorder: true,
  showNextCode: false,
  showQuickAutofillAction: false,
  autoFocusSearch: false
});

export const DEFAULT_STATE = Object.freeze({
  version: 1,
  accounts: [],
  groups: [],
  trash: [],
  settings: DEFAULT_SETTINGS,
  backupMetadata: {
    lastExportAt: 0,
    lastRestoreAt: 0
  }
});

export function createId(prefix = "id") {
  const cryptoObject = globalThis.crypto;
  if (cryptoObject?.randomUUID) return `${prefix}_${cryptoObject.randomUUID()}`;
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}`;
}

export function nowIso() {
  return new Date().toISOString();
}

export function deepMerge(base, patch) {
  if (!patch || typeof patch !== "object") return structuredCloneSafe(base);
  const output = structuredCloneSafe(base);
  for (const [key, value] of Object.entries(patch)) {
    // Backup files come from outside and must not reach into JavaScript's own objects.
    if (key === "__proto__" || key === "constructor" || key === "prototype") continue;
    if (value && typeof value === "object" && !Array.isArray(value)) {
      output[key] = deepMerge(base?.[key] ?? {}, value);
    } else {
      output[key] = value;
    }
  }
  return output;
}

export function structuredCloneSafe(value) {
  if (typeof structuredClone === "function") return structuredClone(value);
  return JSON.parse(JSON.stringify(value));
}
