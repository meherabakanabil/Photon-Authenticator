import { getState, updateState } from "../shared/storage.js";
import { uploadEncryptedBackup, disconnectCloudProvider } from "../shared/cloud.js";
import { generateOtpPreview } from "../shared/otp.js";
import { createEncryptedBackup } from "../shared/backup.js";
import { SESSION_CLOUD_PASSWORD_KEY } from "../shared/constants.js";
import { importQrTextIntoState } from "../shared/qr-import.js";

let automaticBackupInFlight = false;

chrome.runtime.onInstalled.addListener(() => {
  scheduleBackupAlarms().catch(() => {});
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && Object.keys(changes).some((key) => key.startsWith("photon:"))) {
    scheduleBackupAlarms().catch(() => {});
    runAutomaticCloudBackup("change").catch(() => {});
  }
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "photon-cloud-backup") {
    runAutomaticCloudBackup("schedule").catch(() => {});
  }
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status === "complete" && tab.url) {
    injectSmartAutofillIfAllowed(tabId, tab.url).catch(() => {});
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  handleMessage(message, sender)
    .then((response) => sendResponse({ ok: true, ...response }))
    .catch((error) => sendResponse({ ok: false, error: safeError(error) }));
  return true;
});

async function handleMessage(message, sender = {}) {
  if (message?.type === "GET_ACTIVE_TAB_CONTEXT") return getActiveTabContext();
  if (message?.type === "START_QR_AREA_SCAN") return startQrAreaScan();
  if (message?.type === "PHOTON_CAPTURE_VISIBLE_TAB") return captureVisibleTab(sender);
  if (message?.type === "PHOTON_IMPORT_QR_TEXT") return importQrText(message.text);
  if (message?.type === "AUTOFILL_CODE") return autofillCode(message.code, message.accountId);
  if (message?.type === "REQUEST_HOST_PERMISSION") return requestHostPermission(message.origin);
  if (message?.type === "CLOUD_BACKUP_NOW") return backupToCloud(message.providerId, message.encryptedBackup);
  if (message?.type === "DISCONNECT_CLOUD") return disconnectCloud(message.providerId);
  if (message?.type === "PHOTON_SMART_CONTEXT") return smartContext(sender.tab?.url);
  if (message?.type === "PHOTON_SMART_FILL") return smartFill(sender.tab?.url, message.accountId);
  return {};
}

async function startQrAreaScan() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !isScannablePage(tab.url)) {
    throw new Error("Open a webpage with a QR code first.");
  }
  try {
    await chrome.scripting.insertCSS({ target: { tabId: tab.id }, files: ["src/content/qr-area-scan.css"] });
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => {
        window.__photonQrScanTheme = { mode: "dark", accent: "#66e3a1" };
      }
    });
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["src/vendor/jsQR.js", "src/content/qr-area-scan.js"] });
  } catch {
    throw new Error("Photon cannot scan QR codes on this page.");
  }
  return { started: true };
}

async function captureVisibleTab(sender) {
  const targetTab = sender.tab || await getActiveTabForCapture();
  const windowId = Number.isInteger(targetTab?.windowId) ? targetTab.windowId : undefined;
  try {
    const dataUrl = Number.isInteger(windowId)
      ? await chrome.tabs.captureVisibleTab(windowId, { format: "png" })
      : await chrome.tabs.captureVisibleTab({ format: "png" });
    return { dataUrl };
  } catch (error) {
    throw new Error(captureErrorMessage(error));
  }
}

async function importQrText(text) {
  let result;
  await updateState((state) => {
    result = importQrTextIntoState(state, text);
    if (!result.importedCount && !result.duplicateCount) {
      throw new Error("No OTP account found in selected QR code.");
    }
    return state;
  });
  return result;
}

async function getActiveTabContext() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) return { tab: null, matches: [] };
  const state = await getState();
  const url = tab.url || "";
  const matches = matchAccountsByUrl(state.accounts, url);
  return {
    tab: {
      id: tab.id,
      url,
      title: tab.title || ""
    },
    matches
  };
}

async function getActiveTabForCapture() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab || null;
}

async function autofillCode(code, accountId) {
  if (!/^[A-Z0-9]{4,10}$/.test(String(code || ""))) throw new Error("Invalid OTP code.");
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) throw new Error("No active tab is available.");
  await chrome.scripting.insertCSS({ target: { tabId: tab.id }, files: ["src/content/autofill.css"] }).catch(() => {});
  await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["src/content/autofill.js"] });
  const response = await chrome.tabs.sendMessage(tab.id, { type: "PHOTON_FILL_OTP", code });
  if (response?.filled && accountId) {
    await updateState((state) => {
      const account = state.accounts.find((item) => item.id === accountId);
      if (account) {
        account.usageCount = Number(account.usageCount || 0) + 1;
        account.lastUsed = Date.now();
        if (account.type === "HOTP") account.counter = Number(account.counter || 0) + 1;
        account.updatedAt = Date.now();
      }
      return state;
    });
  }
  return response || { filled: false };
}

async function requestHostPermission(origin) {
  if (!origin || !origin.startsWith("http")) throw new Error("This page cannot be granted autofill permission.");
  const pattern = `${new URL(origin).origin}/*`;
  const alreadyGranted = await chrome.permissions.contains({ origins: [pattern] });
  const granted = alreadyGranted || await chrome.permissions.request({ origins: [pattern] });
  if (granted) {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab?.id) await injectSmartAutofillIfAllowed(tab.id, origin);
  }
  return { granted, pattern };
}

async function smartContext(tabUrl) {
  const state = await getState();
  if (!state.settings.autofill.smart || !state.settings.autofill.contentScriptEnabled) return { enabled: false, matches: [] };
  const matches = matchAccountsByUrl(state.accounts, tabUrl).map((account) => ({
    id: account.id,
    issuer: account.issuer,
    name: account.name
  }));
  return { enabled: true, matches };
}

async function smartFill(tabUrl, accountId) {
  const state = await getState();
  if (!state.settings.autofill.smart || !state.settings.autofill.contentScriptEnabled) {
    throw new Error("Smart autofill is disabled.");
  }
  const matches = matchAccountsByUrl(state.accounts, tabUrl);
  const account = matches.find((item) => item.id === accountId) || matches[0];
  if (!account) throw new Error("No matching Photon account was found for this site.");
  const { current } = await generateOtpPreview(account);
  await updateState((next) => {
    const stored = next.accounts.find((item) => item.id === account.id);
    if (stored) {
      stored.usageCount = Number(stored.usageCount || 0) + 1;
      stored.lastUsed = Date.now();
      if (stored.type === "HOTP") stored.counter = Number(stored.counter || 0) + 1;
      stored.updatedAt = Date.now();
    }
    return next;
  });
  return { code: current, accountId: account.id };
}

async function backupToCloud(providerId, encryptedBackup) {
  const state = await getState();
  const providerState = state.cloudProviders[providerId];
  await uploadEncryptedBackup(providerId, providerState, encryptedBackup);
  await updateState((next) => {
    next.cloudProviders[providerId] = {
      ...next.cloudProviders[providerId],
      lastBackupAt: Date.now(),
      status: "Backup complete"
    };
    next.settings.backup.lastBackupAt = Date.now();
    next.settings.backup.lastStatus = "Cloud backup complete";
    return next;
  });
  return { uploaded: true };
}

async function disconnectCloud(providerId) {
  await updateState((state) => {
    state.cloudProviders[providerId] = disconnectCloudProvider();
    return state;
  });
  return { disconnected: true };
}

async function scheduleBackupAlarms() {
  const state = await getState();
  const frequency = state.settings.backup.frequency;
  await chrome.alarms.clear("photon-cloud-backup");
  if (frequency === "daily") {
    chrome.alarms.create("photon-cloud-backup", { periodInMinutes: 1440 });
  } else if (frequency === "weekly") {
    chrome.alarms.create("photon-cloud-backup", { periodInMinutes: 10080 });
  }
}

async function runAutomaticCloudBackup(reason) {
  if (automaticBackupInFlight) return;
  automaticBackupInFlight = true;
  try {
    const state = await getState();
    const frequency = state.settings.backup.frequency;
    if (frequency === "manual") return;
    if (reason === "change" && frequency !== "change") return;
    const connectedProviders = Object.entries(state.cloudProviders).filter(([, provider]) => provider.connected);
    if (!connectedProviders.length) return;
    const password = await getSessionCloudPassword();
    if (!password) {
      await markScheduledBackupNeedsPassword();
      return;
    }
    const encryptedBackup = await createEncryptedBackup(state, password);
    const results = [];
    for (const [providerId, providerState] of connectedProviders) {
      try {
        await uploadEncryptedBackup(providerId, providerState, encryptedBackup);
        results.push([providerId, "Backup complete"]);
      } catch (error) {
        results.push([providerId, error.message]);
      }
    }
    await updateState((next) => {
      for (const [providerId, status] of results) {
        next.cloudProviders[providerId].status = status;
        if (status === "Backup complete") next.cloudProviders[providerId].lastBackupAt = Date.now();
      }
      next.settings.backup.lastBackupAt = Date.now();
      next.settings.backup.lastStatus = results.some(([, status]) => status === "Backup complete")
        ? "Automatic cloud backup complete"
        : "Automatic cloud backup failed";
      return next;
    });
  } finally {
    automaticBackupInFlight = false;
  }
}

async function injectSmartAutofillIfAllowed(tabId, tabUrl) {
  const state = await getState();
  if (!state.settings.autofill.smart || !state.settings.autofill.contentScriptEnabled) return;
  if (!tabUrl?.startsWith("http")) return;
  const pattern = `${new URL(tabUrl).origin}/*`;
  const allowed = await chrome.permissions.contains({ origins: [pattern] });
  if (!allowed) return;
  await chrome.scripting.insertCSS({ target: { tabId }, files: ["src/content/autofill.css"] }).catch(() => {});
  await chrome.scripting.executeScript({ target: { tabId }, files: ["src/content/autofill.js"] }).catch(() => {});
}

async function markScheduledBackupNeedsPassword() {
  const message = "Automatic backup waiting for a session encrypted-backup password.";
  const current = await getState();
  if (current.settings.backup.lastStatus === message) return;
  await updateState((state) => {
    state.settings.backup.lastStatus = message;
    return state;
  });
}

async function getSessionCloudPassword() {
  if (!chrome.storage?.session) return "";
  const result = await chrome.storage.session.get(SESSION_CLOUD_PASSWORD_KEY);
  return result[SESSION_CLOUD_PASSWORD_KEY] || "";
}

function matchAccountsByUrl(accounts, tabUrl) {
  if (!tabUrl) return [];
  let current;
  try {
    current = new URL(tabUrl);
  } catch {
    return [];
  }
  return accounts.filter((account) => {
    if (!account.url) return false;
    try {
      const saved = new URL(account.url);
      return saved.hostname === current.hostname || current.hostname.endsWith(`.${saved.hostname}`);
    } catch {
      return false;
    }
  });
}

function isScannablePage(url) {
  try {
    const protocol = new URL(url).protocol;
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}

function captureErrorMessage(error) {
  const message = String(error?.message || "").trim();
  if (/permission|activeTab|cannot access|not allowed|denied/i.test(message)) {
    return "Photon needs access to capture this page. Open the QR page, click Photon, then scan again.";
  }
  if (/chrome:|chrome-extension:|edge:|about:/i.test(message)) {
    return "Photon cannot capture browser or extension pages.";
  }
  return message || "Could not capture the current page.";
}

function safeError(error) {
  return error?.message || "Photon could not complete that action.";
}
