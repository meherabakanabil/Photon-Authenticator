export const STORAGE_KEY = "photon:vault";
export const SESSION_LOCK_KEY = "photon:lock-session";
export const SESSION_CLOUD_PASSWORD_KEY = "photon:cloud-backup-password";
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

export const CLOUD_PROVIDERS = {
  googleDrive: {
    id: "googleDrive",
    name: "Google Drive",
    authUrl: "https://accounts.google.com/o/oauth2/v2/auth",
    tokenUrl: "https://oauth2.googleapis.com/token",
    uploadUrl: "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart",
    scopes: ["https://www.googleapis.com/auth/drive.file"],
    clientId: ""
  },
  oneDrive: {
    id: "oneDrive",
    name: "OneDrive",
    authUrl: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
    tokenUrl: "https://login.microsoftonline.com/common/oauth2/v2.0/token",
    uploadUrl: "https://graph.microsoft.com/v1.0/me/drive/root:/Photon Authenticator/photon-backup.json.enc:/content",
    scopes: ["Files.ReadWrite.AppFolder", "offline_access"],
    clientId: ""
  },
  dropbox: {
    id: "dropbox",
    name: "Dropbox",
    authUrl: "https://www.dropbox.com/oauth2/authorize",
    tokenUrl: "https://api.dropboxapi.com/oauth2/token",
    uploadUrl: "https://content.dropboxapi.com/2/files/upload",
    scopes: ["files.content.write", "files.content.read"],
    clientId: ""
  }
};

export const DEFAULT_SETTINGS = Object.freeze({
  theme: {
    mode: "dark",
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
  lock: {
    enabled: false,
    pinHash: "",
    pinSalt: "",
    biometricEnabled: false,
    biometricCredentialId: "",
    duration: LOCK_DURATIONS.AFTER_1_MINUTE,
    lastUnlockedAt: 0
  },
  autofill: {
    smart: false,
    contentScriptEnabled: true
  },
  backup: {
    frequency: "manual",
    lastBackupAt: 0,
    lastStatus: "Not configured"
  },
  sortMode: SORT_MODES.CUSTOM,
  hideCodesByDefault: false,
  enableClickHoldReorder: true,
  showNextCode: false
});

export const DEFAULT_STATE = Object.freeze({
  version: 1,
  accounts: [],
  groups: [],
  settings: DEFAULT_SETTINGS,
  cloudProviders: {
    googleDrive: { connected: false, encryptedToken: "", refreshToken: "", lastBackupAt: 0, status: "Disconnected" },
    oneDrive: { connected: false, encryptedToken: "", refreshToken: "", lastBackupAt: 0, status: "Disconnected" },
    dropbox: { connected: false, encryptedToken: "", refreshToken: "", lastBackupAt: 0, status: "Disconnected" }
  },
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
