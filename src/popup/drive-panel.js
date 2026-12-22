// The "Google Drive backup" page in Settings. The syncing itself runs in the service worker,
// because the popup closes as soon as Google's sign-in window opens.

const MIN_PASSWORD_LENGTH = 8;
const $ = (selector) => document.querySelector(selector);

let status = null;
let passwordMode = "set";
let showToast = () => {};
let onVaultChanged = () => {};
let openPanel = () => {};

export function initDrivePanel({ toast, onVaultChange, onOpenPanel }) {
  showToast = toast;
  onVaultChanged = onVaultChange;
  openPanel = onOpenPanel;
  $("#driveSyncNow").addEventListener("click", handleSyncNow);
  $("#driveEnabled").addEventListener("change", handleToggle);
  $("#driveProblemAction").addEventListener("click", handleProblemAction);
  $("#driveSetPassword").addEventListener("click", () => openPasswordModal("set"));
  $("#driveDeleteFile").addEventListener("click", () => openModal("#driveDeleteModal", "#cancelDriveDelete"));
  $("#drivePasswordForm").addEventListener("submit", savePassword);
  $("#cancelDrivePassword").addEventListener("click", closePasswordModal);
  $("#cancelDriveDelete").addEventListener("click", closeDeleteModal);
  $("#confirmDriveDelete").addEventListener("click", deleteBackup);
  $("#drivePasswordModal").addEventListener("click", (event) => {
    if (event.target.id === "drivePasswordModal") closePasswordModal();
  });
  $("#driveDeleteModal").addEventListener("click", (event) => {
    if (event.target.id === "driveDeleteModal") closeDeleteModal();
  });
  globalThis.chrome?.runtime?.onMessage?.addListener((message) => {
    if (message?.type === "DRIVE_STATUS") render(message.status);
    if (message?.type === "DRIVE_VAULT_CHANGED") onVaultChanged();
  });
}

export async function refreshDrivePanel() {
  closePasswordModal();
  closeDeleteModal();
  await send("DRIVE_GET_STATUS").catch((error) => showToast(error.message, true));
}

export function loadDriveStatus() {
  return send("DRIVE_GET_STATUS").catch(() => {});
}

export function isDriveSyncOn() {
  return Boolean(status?.enabled);
}

// Syncs right away and says how it went. Returns true if it worked.
export async function syncNow() {
  if (status && !status.enabled) {
    showToast("Turn on Google Drive sync in Settings first.");
    return false;
  }
  try {
    await send("DRIVE_SYNC");
  } catch (error) {
    showToast(error.message, true);
    return false;
  }
  if (!status.enabled || status.problem) {
    showToast(status.message || "Google Drive sync is off.", true);
    return false;
  }
  showToast("Synced with Google Drive.");
  return true;
}

async function handleSyncNow(event) {
  const button = event.currentTarget;
  if (button.getAttribute("aria-busy") === "true") return;
  // The Google Drive page has the switch, and the button that fixes a sign-in or password problem.
  if (!isDriveSyncOn()) {
    showToast("Turn on Google Drive sync first.");
    openPanel();
    return;
  }
  button.setAttribute("aria-busy", "true");
  const worked = await syncNow();
  renderSyncNow();
  if (!worked && status.problem !== "error" && !button.closest(".is-hidden")) openPanel();
}

function renderSyncNow() {
  const { enabled, syncing, problem, lastSyncedAt } = status;
  $("#driveSyncNow").setAttribute("aria-busy", String(syncing));
  $("#driveSyncNowHelp").textContent = !enabled
    ? "Google Drive sync is off"
    : syncing
      ? "Syncing..."
      : problem
        ? "The last sync did not finish"
        : lastSyncedAt ? `Last synced ${formatTime(lastSyncedAt)}` : "Not synced yet";
}

async function send(type, data = {}) {
  const response = await chrome.runtime.sendMessage({ type, ...data });
  if (!response?.ok) throw new Error(response?.error || "Photon could not complete that action.");
  if (response.status) render(response.status);
  return response.status;
}

function render(next) {
  status = next;
  const { enabled, connecting, syncing, problem, hasPassword, message } = status;
  const toggle = $("#driveEnabled");
  toggle.checked = enabled || connecting;
  toggle.disabled = connecting || !status.configured || !status.supported;
  $("#driveHelp").textContent = connecting
    ? "Choose your account in the Google window."
    : "Keep your accounts the same on all your devices.";

  const notice = !status.supported
    ? "This browser does not let extensions sign in to Google. Use Export to back up your accounts."
    : status.configured ? message : "Google sign-in is not set up in this copy of Photon yet. The steps are in docs/google-drive-setup.md.";
  const action = enabled ? { "sign-in": "Sign in again", password: "Enter password", "no-password": "Set password" }[problem] : "";
  $("#driveProblem").classList.toggle("is-hidden", !notice || connecting);
  $("#driveProblemText").textContent = notice;
  $("#driveProblemAction").classList.toggle("is-hidden", !action || connecting);
  $("#driveProblemAction").textContent = action || "";

  $("#driveConnected").classList.toggle("is-hidden", !enabled);
  $("#driveSetPassword").disabled = problem === "password";
  $("#driveSetPasswordTitle").textContent = hasPassword ? "Change password" : "Set password";
  $("#driveEmail").textContent = status.email;
  $("#driveLastSync").textContent = syncing ? "Syncing..." : formatTime(status.lastSyncedAt);
  renderSyncNow();
}

async function handleToggle(event) {
  const toggle = event.currentTarget;
  toggle.disabled = true;
  try {
    if (toggle.checked) {
      await send("DRIVE_CONNECT");
      if (status.enabled && !status.problem) showToast("Google Drive sync is on.");
    } else {
      await send("DRIVE_DISCONNECT");
      showToast("Google Drive sync is off.");
    }
  } catch (error) {
    showToast(error.message, true);
    await refreshDrivePanel();
  }
}

async function handleProblemAction() {
  if (status.problem === "password") return openPasswordModal("enter");
  if (status.problem === "no-password") return openPasswordModal("set");
  await send("DRIVE_CONNECT").catch((error) => showToast(error.message, true));
}

function openPasswordModal(mode) {
  const entering = mode === "enter";
  const changing = !entering && status.hasPassword;
  passwordMode = changing ? "change" : mode;
  $("#drivePasswordTitle").textContent = entering ? "Enter password" : changing ? "Change password" : "Set password";
  $("#driveOldPasswordField").classList.toggle("is-hidden", !changing);
  $("#drivePasswordLabel").textContent = entering ? "Backup password" : "New password";
  $("#drivePassword").placeholder = entering ? "The one set on your other device" : `At least ${MIN_PASSWORD_LENGTH} characters`;
  $("#drivePasswordConfirmField").classList.toggle("is-hidden", entering);
  $("#drivePasswordHelp").textContent = entering
    ? "This backup was protected with a password on another device."
    : "Your other devices will ask for it. Photon cannot recover it if you forget it.";
  openModal("#drivePasswordModal", changing ? "#driveOldPassword" : "#drivePassword");
}

async function savePassword(event) {
  event.preventDefault();
  const password = $("#drivePassword").value;
  const entering = passwordMode === "enter";
  const oldPassword = $("#driveOldPassword").value;
  if (passwordMode === "change" && !oldPassword) return showPasswordError("Enter your old password.");
  if (!password) return showPasswordError(passwordMode === "change" ? "Enter a new password." : "Enter a password.");
  if (!entering && password.length < MIN_PASSWORD_LENGTH) return showPasswordError(`Use at least ${MIN_PASSWORD_LENGTH} characters.`);
  if (!entering && password !== $("#drivePasswordConfirm").value) return showPasswordError("The passwords do not match.");

  const button = $("#saveDrivePassword");
  showPasswordError("");
  button.disabled = true;
  button.textContent = entering ? "Checking..." : "Saving...";
  try {
    await send(entering ? "DRIVE_ENTER_PASSWORD" : "DRIVE_SET_PASSWORD", { password, oldPassword });
    closePasswordModal();
    showToast(entering ? "Backup unlocked." : "Password saved.");
  } catch (error) {
    showPasswordError(error.message);
  } finally {
    button.disabled = false;
    button.textContent = "Save";
  }
}

async function deleteBackup() {
  const button = $("#confirmDriveDelete");
  button.disabled = true;
  try {
    await send("DRIVE_DELETE");
    showToast("Backup file deleted.");
  } catch (error) {
    showToast(error.message, true);
  } finally {
    button.disabled = false;
    closeDeleteModal();
  }
}

function openModal(modal, focusTarget) {
  $(modal).classList.remove("is-hidden");
  requestAnimationFrame(() => $(focusTarget).focus());
}

function closePasswordModal() {
  $("#drivePasswordModal").classList.add("is-hidden");
  $("#drivePasswordForm").reset();
  showPasswordError("");
}

function closeDeleteModal() {
  $("#driveDeleteModal").classList.add("is-hidden");
}

function showPasswordError(message) {
  $("#drivePasswordError").textContent = message;
}

function formatTime(time) {
  if (!time) return "Not synced yet";
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(time);
}
