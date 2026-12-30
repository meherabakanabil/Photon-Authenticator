import { LOCK_DURATIONS, LOCK_KEY, SCAN_KEY, SESSION_LOCK_KEY, WELCOME_KEY } from "../shared/constants.js";
import { addToInbox, getLockInfo, getLockRemainingMs, isLocked, lockIfExpired, lockVault, requireUnlocked } from "../shared/lock.js";
import { setActionLockIcon } from "../shared/lock-icon.js";
import { localSet, sessionGet } from "../shared/local-store.js";
import { parseOtpEntriesFromText } from "../shared/otpauth.js";
import { importQrTextIntoState } from "../shared/qr-import.js";
import { updateState } from "../shared/storage.js";
import {
  connectDrive, deleteDriveBackup, disconnectDrive, enterDrivePassword, getDriveStatus, setDrivePassword,
  startDriveSync, syncDrive, syncDriveOnOpen
} from "./drive-sync.js";

const LOCK_ALARM_NAME = "photon-lock-expiry";
const SCAN_TIME_MS = 10 * 60 * 1000;
const RECONNECT_TIME_MS = 3000;

let lockTimer = null;
let keepAlive = null;
const popupPorts = new Set();

// Scripts that Photon adds to websites must never be able to read this storage.
for (const area of ["local", "session"]) {
  chrome.storage[area]?.setAccessLevel?.({ accessLevel: "TRUSTED_CONTEXTS" })?.catch?.(() => {});
}

const refresh = () => refreshLock().catch(() => {});

refreshLock({ force: true }).catch(() => {});
setTimeout(() => lockWithoutPopup().catch(() => {}), RECONNECT_TIME_MS);

// Tells an open popup what changed. With no popup open there is nobody to tell.
startDriveSync({ onUpdate: (message) => chrome.runtime.sendMessage(message).catch(() => {}) });

chrome.runtime.onInstalled?.addListener(({ reason }) => {
  // Shows the welcome pages when Photon is opened for the first time (popup/welcome.js).
  if (reason === "install") localSet({ [WELCOME_KEY]: true }).catch(() => {});
  refresh();
});
chrome.runtime.onStartup?.addListener(refresh);
chrome.alarms?.onAlarm?.addListener((alarm) => {
  if (alarm?.name === LOCK_ALARM_NAME) refresh();
});

chrome.runtime.onConnect?.addListener((port) => {
  if (port?.name !== "photon-popup" || !isPhotonPage(port.sender)) return;
  popupPorts.add(port);
  port.onMessage.addListener((message) => {
    if (message?.type === "POPUP_UNLOCKED") syncDriveOnOpen().catch(() => {});
  });
  port.onDisconnect.addListener(() => {
    popupPorts.delete(port);
    lockWithoutPopup().catch(() => {});
  });
});

chrome.storage?.onChanged?.addListener((changes, areaName) => {
  if ((areaName === "local" && LOCK_KEY in changes) || (areaName === "session" && SESSION_LOCK_KEY in changes)) refresh();
});

// "Immediately" means: as soon as no Photon window is open.
async function lockWithoutPopup() {
  if (popupPorts.size === 0 && (await getLockInfo()).duration === LOCK_DURATIONS.IMMEDIATELY) await lockVault();
  await refreshLock();
}

// Takes the key away when its time is over, and comes back at the right moment to do so.
async function refreshLock({ force = false } = {}) {
  const locked = await lockIfExpired();
  await setActionLockIcon(locked, { force });
  const remainingMs = await getLockRemainingMs();
  clearTimeout(lockTimer);
  if (remainingMs === null) {
    clearInterval(keepAlive);
    keepAlive = null;
    chrome.alarms?.clear?.(LOCK_ALARM_NAME);
    return;
  }
  // The browser stops this worker when it is idle. The alarm still wakes it then.
  keepAlive ||= setInterval(() => {
    chrome.runtime.getPlatformInfo?.(() => {});
    refresh();
  }, 5000);
  chrome.alarms?.create?.(LOCK_ALARM_NAME, { when: Date.now() + remainingMs + 50 });
  lockTimer = setTimeout(refresh, remainingMs + 50);
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  handleMessage(message, sender)
    .then((response) => sendResponse({ ok: true, ...response }))
    .catch((error) => sendResponse({ ok: false, error: safeError(error) }));
  return true;
});

async function handleMessage(message, sender = {}) {
  // The QR scanner runs inside a website, so it may only do these two things, and only while a
  // scan that the user started is running in that tab.
  if (message?.type === "PHOTON_CAPTURE_VISIBLE_TAB") return captureVisibleTab(await requireScan(sender));
  if (message?.type === "PHOTON_IMPORT_QR_TEXT") {
    await requireScan(sender);
    return importQrText(message.text);
  }

  if (!isPhotonPage(sender)) throw new Error("Not allowed.");
  if (message?.type === "PHOTON_PING_LOCK_SYNC") {
    await refreshLock({ force: true });
    return { lockSyncReady: true, version: 8 };
  }
  if (message?.type === "DRIVE_GET_STATUS") return { status: await getDriveStatus() };

  await requireUnlocked();
  if (message?.type === "AUTOFILL_CODE") return autofillCode(message.code, message.accountId);
  if (message?.type === "DRIVE_CONNECT") await connectDrive();
  else if (message?.type === "DRIVE_DISCONNECT") await disconnectDrive();
  else if (message?.type === "DRIVE_SYNC") await syncDrive();
  else if (message?.type === "DRIVE_SET_PASSWORD") await setDrivePassword(message.password, message.oldPassword);
  else if (message?.type === "DRIVE_ENTER_PASSWORD") await enterDrivePassword(message.password);
  else if (message?.type === "DRIVE_DELETE") await deleteDriveBackup();
  else return {};
  return { status: await getDriveStatus() };
}

// Photon's own pages, and never the scripts it adds to websites.
function isPhotonPage(sender) {
  return Boolean(sender?.url?.startsWith(chrome.runtime.getURL("")));
}

async function requireScan(sender) {
  const scan = await sessionGet(SCAN_KEY);
  const age = Date.now() - (scan?.at || 0);
  if (!scan || sender.tab?.id !== scan.tabId || !sender.tab.active || age < 0 || age > SCAN_TIME_MS) {
    throw new Error("This scan is over. Open Photon and scan again.");
  }
  return sender.tab;
}

async function captureVisibleTab(tab) {
  try {
    return { dataUrl: await chrome.tabs.captureVisibleTab(tab.windowId, { format: "png" }) };
  } catch (error) {
    throw new Error(captureErrorMessage(error));
  }
}

async function importQrText(text) {
  if (!parseOtpEntriesFromText(text).entries.length) throw new Error("No OTP account found in selected QR code.");
  if (await isLocked()) {
    await addToInbox(text);
    return { waiting: true };
  }
  let result;
  await updateState((state) => {
    result = importQrTextIntoState(state, text);
    return state;
  });
  return result;
}

async function autofillCode(code, accountId) {
  if (!/^[A-Z0-9]{4,10}$/.test(String(code || ""))) throw new Error("Invalid OTP code.");
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) throw new Error("No active tab is available.");
  await chrome.scripting.insertCSS({ target: { tabId: tab.id }, files: ["/src/content/autofill.css"] }).catch(() => {});
  await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["/src/content/autofill.js"] });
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
