import { passkeysWork, popupClosesForFiles } from "../shared/browser.js";
import { ACCOUNT_NAME_DISPLAY_MODES, DRAFT_KEY, LOCK_DURATIONS, OPEN_PANEL_KEY, SCAN_KEY, SESSION_LOCK_KEY, SORT_MODES } from "../shared/constants.js";
import { getState, importWaitingScans, normalizeState, saveState, updateState } from "../shared/storage.js";
import { createAccount, createGroup, nextAccountCustomOrder } from "../shared/models.js";
import { generateOtpPreview, validateOtpSecret } from "../shared/otp.js";
import { createOtpAuthUrl, parseOtpEntriesFromText } from "../shared/otpauth.js";
import { filterAccounts, getDuplicateIssuerNames, sortAccounts } from "../shared/sorting.js";
import { applyCustomOrder, PointerReorderController } from "../shared/reorder.js";
import { createCustomIconFromFile, createGeneratedIcon, dominantColorFromDataUrl, GENERATED_ICON_COLORS, isThemeContrastIconColor, isUsableIconRingColor, randomGeneratedIconColor, THEME_CONTRAST_ICON_COLOR } from "../shared/icons.js";
import { applyTheme } from "../shared/theme.js";
import { decodeQrImageFile, startQrCameraScan } from "../shared/qr.js";
import { importQrTextIntoState } from "../shared/qr-import.js";
import { createQrCodeSvg } from "../shared/qr-code.js";
import { sessionGet, sessionRemove, sessionSet } from "../shared/local-store.js";
import {
  changePin, getLockInfo, isLocked, lockVault, noteActivity, removeLock, removePasskey, setLockDuration, setPin, setUpPasskey,
  unlockWithPasskey, unlockWithPin
} from "../shared/lock.js";
import { backupFilename, createEncryptedBackup, createPlainBackup, parseBackupFile, previewRestoreBackup, restoreBackup } from "../shared/backup.js";
import { initDrivePanel, isDriveSyncOn, loadDriveStatus, refreshDrivePanel, syncNow } from "./drive-panel.js";
import { initPullSync } from "./pull-sync.js";
import { initTrashPanel, openTrashPanel, renderTrash } from "./trash-panel.js";
import { initWelcome, showsWelcome } from "./welcome.js";
import { removeExpiredTrash, trashAccounts } from "../shared/trash.js";

// While locked, this page holds no accounts at all, only the settings that the lock screen needs.
let lock = await getLockInfo();
let locked = await isLocked();
let state = normalizeState({ settings: lock.look });
let openError = "";
if (!locked) {
  try {
    state = await openVault();
  } catch (error) {
    locked = true;
    openError = error.message || "Photon could not open your vault.";
  }
}
let welcome = !locked && await showsWelcome();
let visibleAccounts = [];
let reorderController;
let pendingImports = [];
let pendingRestore = null;
let pendingTextFileImport = null;
let stopScanner;
let revealCodes = new Set();
let renderToken = 0;
let settingsSaveTimer;
let currentView = "dashboard";
let currentSettingsPanel = "menu";
let pinMode = "";
let currentImportMode = "menu";
let settingsBackTarget = "";
let pendingManualGroupId = "";
let pendingPopupRenameGroupId = "";
let openCardMenuId = "";
let menuButtonActive = false;
let timerRefreshPending = false;
let suppressCardCopyUntil = 0;
let moveModeActive = false;
let transferAccountId = "";
let transferUri = "";
let popupPort = null;
let lastActivityAt = 0;

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

applyTheme(state.settings);
window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
  if (state.settings.theme.mode === "system") {
    applyTheme(state.settings);
  }
});
setInitialControls();
enhanceCustomSelects();
if (!passkeysWork) $$("[data-passkey]").forEach((element) => element.classList.add("is-hidden"));
if (inOwnWindow()) fitOwnWindow().catch(() => {});
else if (popupClosesForFiles) document.addEventListener("click", chooseFileInOwnWindow, true);
bindEvents();
if (welcome) initWelcome({ onDone: closeWelcome });
render();
connectToWorker();
watchLock();
showWaitingToast();
if (!locked) afterOpen();
setInterval(() => refreshAccountTimersInPlace(), 100);

function bindEvents() {
  $("#backButton").addEventListener("click", handleTopBack);
  $("#importButton").addEventListener("click", () => showView("import"));
  $("#openOptions").addEventListener("click", () => {
    settingsBackTarget = "";
    showView("settings");
  });
  $("#moveModeButton").addEventListener("click", toggleMoveMode);
  $("#manualHeaderSave").addEventListener("click", handleHeaderAction);
  $("#lockButton").addEventListener("click", () => lockNow());
  $("#unlockForm").addEventListener("submit", unlockFromPin);
  $("#biometricUnlock").addEventListener("click", unlockFromBiometric);
  $("#togglePinVisibility").addEventListener("click", togglePinVisibility);
  $$("[data-view-trigger]").forEach((button) => {
    button.addEventListener("click", () => showView(button.dataset.viewTrigger));
  });
  $$("[data-settings-trigger]").forEach((button) => {
    button.addEventListener("click", () => {
      settingsBackTarget = button.id === "emptyImportButton" && button.dataset.settingsTrigger === "import" ? "dashboard" : "";
      showView("settings");
      showSettingsPanel(button.dataset.settingsTrigger);
    });
  });
  $$("[data-import-trigger]").forEach((button) => {
    button.addEventListener("click", () => {
      if (button.dataset.importTrigger === "manual") resetManualForm();
      showView("import");
      showImportMode(button.dataset.importTrigger);
    });
  });
  $$("[data-settings-import-files]").forEach((button) => {
    button.addEventListener("click", () => showSettingsPanel("import-files"));
  });
  $$(".import-tab").forEach((button) => button.addEventListener("click", () => handleImportModeClick(button.dataset.importMode)));
  $("#searchInput").addEventListener("input", () => renderAccounts());
  $("#clearSearch").addEventListener("click", clearSearchInput);
  $("#groupFilter").addEventListener("change", () => renderAccounts());
  $("#sortMode").addEventListener("change", saveSortMode);
  $("#manualForm").addEventListener("submit", saveManualAccount);
  $("#manualForm").elements.note.addEventListener("input", autoResizeManualNote);
  $("#manualForm").elements.issuer.addEventListener("input", updateManualIconFromIssuer);
  $("#manualIconButton").addEventListener("click", () => $("#manualIconFile").click());
  $("#manualIconFile").addEventListener("change", updateManualIconFromFile);
  $("#toggleSecretVisibility").addEventListener("click", toggleSecretVisibility);
  $("#manualGroupButton").addEventListener("click", openManualGroupModal);
  $("#closeManualGroupModal").addEventListener("click", closeManualGroupModal);
  $("#manualGroupModal").addEventListener("click", closeManualGroupModalOnBackdrop);
  $("#manualGroupOptions").addEventListener("click", selectManualGroupOption);
  $("#createManualGroupButton").addEventListener("click", createManualGroupFromModal);
  $("#clearManualGroupSelection").addEventListener("click", clearManualGroupSelection);
  $("#saveManualGroupSelection").addEventListener("click", saveManualGroupSelection);
  $("#qrImageInput")?.addEventListener("change", importQrImages);
  $("#qrImageDropZone")?.addEventListener("dragenter", handleQrImageDrag);
  $("#qrImageDropZone")?.addEventListener("dragover", handleQrImageDrag);
  $("#qrImageDropZone")?.addEventListener("dragleave", handleQrImageDragLeave);
  $("#qrImageDropZone")?.addEventListener("drop", handleQrImageDrop);
  $("#importPreviewButton").addEventListener("click", importPreviewedAccounts);
  $("#startScan").addEventListener("click", startScanner);
  $("#stopScan").addEventListener("click", stopScannerIfRunning);
  $("#accountsList").addEventListener("click", handleAccountClick);
  $("#accountsList").addEventListener("pointerover", handleCardMenuPointerOver);
  $("#accountsList").addEventListener("pointerout", handleCardMenuPointerOut);
  $("#accountsList").addEventListener("focusin", handleCardMenuFocusIn);
  $("#accountsList").addEventListener("focusout", handleCardMenuFocusOut);
  $("#accountActionBar").addEventListener("click", handleHeaderAccountAction);
  $("#transferCopyUri").addEventListener("click", copyTransferUri);
  document.addEventListener("click", closeAccountMenuOnOutsideClick);
  document.addEventListener("keydown", closeAccountMenuOnEscape);
  $$(".settings-menu-row").forEach((button) => button.addEventListener("click", () => {
    if (button.dataset.externalUrl) {
      openExternalUrl(button.dataset.externalUrl);
      return;
    }
    showSettingsPanel(button.dataset.settingsPanel);
  }));
  $$(".info-link").forEach((link) => link.addEventListener("click", (event) => {
    event.preventDefault();
    openExternalUrl(link.href);
  }));
  $("#settingsPanelBack").addEventListener("click", () => showSettingsPanel("menu"));
  $("#settingsView").addEventListener("change", handleSettingsAutoSave);
  $("#settingsView").addEventListener("input", handleSettingsAutoInput);
  $("#pinForm").addEventListener("submit", savePinSettings);
  $("#cancelPin").addEventListener("click", closePinModal);
  $("#pinModal").addEventListener("click", (event) => {
    if (event.target.id === "pinModal") closePinModal();
  });
  $("#changePinButton").addEventListener("click", () => openPinModal(lock.needsUpgrade ? "new" : "change"));
  $("#popupGroupForm").addEventListener("submit", createPopupGroup);
  $("#popupGroupsList").addEventListener("click", handlePopupGroupClick);
  $("#popupRenameGroupForm").addEventListener("submit", savePopupGroupRename);
  $("#cancelPopupRenameGroup").addEventListener("click", closePopupGroupRenameModal);
  $("#popupRenameGroupModal").addEventListener("click", closePopupGroupRenameModalOnBackdrop);
  $("#popupPlainBackup").addEventListener("click", downloadPopupPlainBackup);
  $("#popupEncryptedBackup").addEventListener("click", downloadPopupEncryptedBackup);
  $("#popupBackupFile").addEventListener("change", previewPopupBackupFile);
  $("#popupBackupFileDropZone").addEventListener("dragenter", handlePopupImportFileDrag);
  $("#popupBackupFileDropZone").addEventListener("dragover", handlePopupImportFileDrag);
  $("#popupBackupFileDropZone").addEventListener("dragleave", handlePopupImportFileDragLeave);
  $("#popupBackupFileDropZone").addEventListener("drop", handlePopupImportFileDrop);
  $("#popupRestorePreview").addEventListener("click", restorePopupBackupClick);
  initDrivePanel({ toast, onVaultChange: reloadSyncedVault, onOpenPanel: () => showSettingsPanel("drive") });
  loadDriveStatus();
  initTrashPanel({ toast, escapeHtml, renderIcon: renderTrashIcon, changeTrash });
  initPullSync({
    view: $("#dashboardView"),
    label: $("#pullSyncLabel"),
    canPull: () => !locked && currentView === "dashboard" && !moveModeActive,
    canWheel: isDriveSyncOn,
    onSync: syncNow
  });
}

async function reloadSyncedVault() {
  if (locked) return;
  state = await getState();
  populateGroups();
  renderPopupSettingsLists();
  if (!moveModeActive) await renderAccounts();
}

// Signing in to Google closes the popup, and so does choosing a file in some browsers. When
// Photon opens again, go back to the same page.
async function openRequestedPanel() {
  const request = await sessionGet(OPEN_PANEL_KEY);
  if (!request) return;
  const draft = await sessionGet(DRAFT_KEY);
  await sessionRemove([OPEN_PANEL_KEY, DRAFT_KEY]);
  if (Date.now() - request.at > 120000) return;
  if (request.panel === "manual") return openManualDraft(draft);
  if (request.panel === "image") {
    showView("import");
    showImportMode("image");
    return;
  }
  showView("settings");
  showSettingsPanel(request.panel);
}

function inOwnWindow() {
  return location.search === "?window";
}

async function fitOwnWindow() {
  const page = document.documentElement;
  const { id } = await chrome.windows.getCurrent();
  await chrome.windows.update(id, {
    width: window.outerWidth - window.innerWidth + page.offsetWidth,
    height: window.outerHeight - window.innerHeight + Number.parseInt(getComputedStyle(page).getPropertyValue("--popup-height"), 10)
  });
}

async function chooseFileInOwnWindow(event) {
  const panel = { manualIconFile: "manual", qrImageInput: "image", popupBackupFile: "import-files" }[event.target.id];
  if (!panel) return;
  event.preventDefault();
  try {
    await sessionSet({ [OPEN_PANEL_KEY]: { panel, at: Date.now() } });
    // In memory only, and locking Photon removes it.
    if (panel === "manual") await sessionSet({ [DRAFT_KEY]: readManualDraft() });
    await chrome.windows.create({
      url: chrome.runtime.getURL("src/popup/popup.html?window"),
      type: "popup",
      width: window.innerWidth + 16,
      height: window.innerHeight + 40
    });
    window.close();
  } catch {
    await sessionRemove([OPEN_PANEL_KEY, DRAFT_KEY]);
    toast("Could not open a window to choose the file.", true);
  }
}

function readManualDraft() {
  const { iconFile, ...fields } = Object.fromEntries(new FormData($("#manualForm")));
  return { fields, iconColor: getManualIconColor() };
}

// Locking in between removes the draft. The page then opens empty.
function openManualDraft(draft) {
  const account = state.accounts.find((item) => item.id === draft?.fields.id);
  if (account) {
    editAccount(account);
  } else {
    resetManualForm();
    showView("import");
    showImportMode("manual");
  }
  if (!draft) return;
  const form = $("#manualForm");
  for (const [name, value] of Object.entries(draft.fields)) form.elements[name].value = value;
  setManualIconColor(draft.iconColor);
  if (!account) updateManualIconPreview();
  autoResizeManualNote();
  updateManualGroupButtonText(draft.fields.groupId);
  syncCustomSelects();
}

async function handleHeaderAction() {
  if (currentView === "import" && currentImportMode === "urls") {
    await parseUrlImports();
    return;
  }
  if (currentView === "import" && currentImportMode === "manual") {
    $("#manualForm").requestSubmit();
  }
}

function setInitialControls() {
  $("#sortMode").value = normalizeSortMode(state.settings.sortMode);
  populateGroups();
  updateQuickFilterState();
  populatePopupSettings();
  resetManualForm();
}

function normalizeSortMode(mode) {
  return Object.values(SORT_MODES).includes(mode) ? mode : SORT_MODES.CUSTOM;
}

// The code page keeps the original stylesheet (code-page.css); every other screen,
// the lock screen included, uses the redesigned popup.css. Only one sheet is active at a time.
function syncViewStyles() {
  const useCodePageStyles = !locked && !welcome && currentView === "dashboard";
  $("#codePageStyles").media = useCodePageStyles ? "all" : "not all";
  $("#appStyles").media = useCodePageStyles ? "not all" : "all";
}

function render() {
  applyTheme(state.settings);
  syncViewStyles();
  $(".shell").classList.toggle("is-locked", locked);
  $("#lockedView").classList.toggle("is-hidden", !locked);
  $(".shell").classList.toggle("is-welcome", welcome);
  $("#welcomeView").classList.toggle("is-hidden", !welcome);
  $("#appView").classList.toggle("is-hidden", locked || welcome);
  updateBiometricUnlockState();
  updateLockButtonState();
  checkWorkerVersion();
  $("#backButton").disabled = locked;
  $("#importButton").disabled = locked;
  $("#openOptions").disabled = locked;
  $("#manualHeaderSave").disabled = locked;
  if (!locked) {
    populateGroups();
    populatePopupSettings();
    renderPopupSettingsLists();
    renderAccounts();
    updateMoveModeButtonState();
    focusSearchIfEnabled();
    openRequestedPanel().catch(() => {});
  } else {
    setTimeout(() => $("#pinInput").focus(), 50);
  }
}

function closeWelcome() {
  welcome = false;
  render();
}

async function ensureAccountIconMetadata(currentState) {
  let changed = false;
  const usedGeneratedColors = new Set();
  const accounts = [];
  for (const account of currentState.accounts) {
    const hasCustomIcon = account.icon?.type === "custom" && account.icon.data;
    const hasGeneratedIcon = account.icon?.type === "generated" && account.icon.color;
    if (hasCustomIcon) {
      if (isUsableIconRingColor(account.icon.color) || account.icon.colorMode === THEME_CONTRAST_ICON_COLOR) {
        accounts.push(account);
        continue;
      }
      try {
        const color = await dominantColorFromDataUrl(account.icon.data);
        changed = true;
        accounts.push({
          ...account,
          icon: {
            ...account.icon,
            color: isThemeContrastIconColor(color) ? "" : color,
            colorMode: isThemeContrastIconColor(color) ? THEME_CONTRAST_ICON_COLOR : ""
          }
        });
        continue;
      } catch {
        accounts.push(account);
        continue;
      }
    }

    const generatedColorKey = hasGeneratedIcon ? account.icon.color.toLowerCase() : "";
    if (hasGeneratedIcon && isUsableIconRingColor(account.icon.color) && !usedGeneratedColors.has(generatedColorKey)) {
      usedGeneratedColors.add(generatedColorKey);
      accounts.push(account);
      continue;
    }

    const icon = createGeneratedIcon(randomGeneratedIconColor(usedGeneratedColors));
    if (icon.color) usedGeneratedColors.add(icon.color.toLowerCase());
    changed = true;
    accounts.push({
      ...account,
      icon
    });
  }
  return changed ? saveState({ ...currentState, accounts }) : currentState;
}

async function renderAccounts({ soft = false } = {}) {
  if (locked) return;
  const currentToken = ++renderToken;
  const query = $("#searchInput").value;
  const groupId = $("#groupFilter").value || "all";
  const sortMode = $("#sortMode").value;
  updateQuickFilterState();
  updateFloatingAddVisibility();
  visibleAccounts = sortAccounts(filterAccounts(state.accounts, { query, groupId, groups: state.groups }), sortMode);
  if (openCardMenuId && !visibleAccounts.some((account) => account.id === openCardMenuId)) openCardMenuId = "";

  updateDashboardEmptyState();
  if (!visibleAccounts.length) {
    $("#accountsList").innerHTML = "";
    return;
  }

  const duplicates = getDuplicateIssuerNames(state.accounts);
  const now = Date.now();
  const previews = await Promise.all(visibleAccounts.map(async (account) => {
    try {
      return { account, preview: await generateOtpPreview(account, now) };
    } catch (error) {
      return { account, error };
    }
  }));
  if (currentToken !== renderToken) return;

  const count = visibleAccounts.length;
  const countText = count === 1 ? "1 entry" : `${count} entries`;
  const footerHtml = `<div class="accounts-count-footer">Showing ${countText}</div>`;

  $("#accountsList").innerHTML = previews.map(({ account, preview, error }, index) => (
    renderAccountCard(account, preview, error, duplicates, index, sortMode, now)
  )).join("") + footerHtml;
  syncAccountMenus();

  if (!soft) installReorderController();
}

function updateDashboardEmptyState() {
  const hasAccounts = state.accounts.length > 0;
  const hasVisibleAccounts = visibleAccounts.length > 0;
  const isFilteredEmpty = hasAccounts && !hasVisibleAccounts;
  // Nothing to search without accounts. A search without results keeps the box, so it can be cleared.
  $("#searchToolbar").classList.toggle("is-hidden", !hasAccounts);
  if (!hasAccounts) $("#searchInput").value = "";
  $("#emptyState").classList.toggle("is-hidden", hasVisibleAccounts);
  $("#emptyStateTitle").textContent = isFilteredEmpty ? "No accounts found" : "No accounts added";
  $("#emptyStateText").classList.toggle("is-hidden", isFilteredEmpty);
  $("#emptyStateText").textContent = "Add your first account or import file";
  $("#emptyImportButton").classList.toggle("is-hidden", isFilteredEmpty);
  $("#emptyAddButton").textContent = isFilteredEmpty ? "Add Now" : "Add New";
}

async function refreshAccountTimersInPlace() {
  if (timerRefreshPending || locked || currentView !== "dashboard") return;
  const cards = $$("#accountsList .otp-card");
  if (!cards.length) return;

  timerRefreshPending = true;
  const now = Date.now();
  try {
    await Promise.all(cards.map(async (card) => {
      const account = state.accounts.find((item) => item.id === card.dataset.id);
      if (!account) return;

      try {
        const ringTiming = getRingTiming(account, now);
        const isExpiring = ringTiming.period - ringTiming.elapsed <= 5 && account.type !== "HOTP";
        const ring = $(".account-icon-ring", card);
        const code = $(".otp-code", card);
        const nextCode = $(".next-otp-code", card);

        if (ring) {
          ring.style.setProperty("--ring-progress", account.type === "HOTP" ? "0" : String(ringTiming.progress || 0));
          const timeRemaining = Math.max(0, Math.ceil(ringTiming.period - ringTiming.elapsed));
          ring.setAttribute("aria-label", account.type === "HOTP" ? "Counter based code" : `${timeRemaining} seconds remaining`);
        }

        card.classList.toggle("is-expiring", isExpiring);
        const codeHidden = state.settings.hideCodesByDefault && !revealCodes.has(account.id);
        if (code) {
          code.classList.toggle("is-expiring-code", isExpiring && !codeHidden);
        }

        if (account.type !== "HOTP") {
          const currentCounter = Math.floor(now / 1000 / ringTiming.period);
          const lastCounter = Number(card.dataset.otpCounter);

          if (isNaN(lastCounter) || lastCounter !== currentCounter) {
            card.dataset.otpCounter = String(currentCounter);
            const preview = await generateOtpPreview(account, now);
            if (code && !codeHidden) {
              code.textContent = formatCode(preview.current);
            }
            if (nextCode && state.settings.showNextCode && preview.next && !codeHidden) {
              nextCode.textContent = formatCode(preview.next);
            }
          }
        }
      } catch {
        const ring = $(".account-icon-ring", card);
        const code = $(".otp-code", card);
        if (ring) ring.style.setProperty("--ring-progress", "0");
        if (code && !code.classList.contains("is-hidden-code")) code.textContent = "Error";
      }
    }));
  } finally {
    timerRefreshPending = false;
  }
}

function clearSearchInput() {
  const input = $("#searchInput");
  input.value = "";
  input.focus();
  renderAccounts();
}

function renderAccountCard(account, preview, error, duplicates, index, sortMode, now = Date.now()) {
  const codeHidden = state.settings.hideCodesByDefault && !revealCodes.has(account.id);
  const displayName = shouldShowAccountName(account, duplicates);
  const isExpiring = preview?.timeRemaining <= 5 && account.type !== "HOTP";
  const ringTiming = getRingTiming(account, now);
  const currentCounter = account.type === "HOTP" ? 0 : Math.floor(now / 1000 / ringTiming.period);
  const icon = account.icon?.type === "custom" && account.icon.data ? account.icon.data : "";
  const currentCode = error ? "Error" : preview.current;
  const menuOpen = openCardMenuId === account.id;
  const accountName = displayName.value ? `(${displayName.value})` : "";
  const ringColor = accountIconColor(account);
  const iconStyle = `--account-ring-color:${ringColor};--account-icon-bg:${icon ? "transparent" : ringColor};--ring-progress:${ringTiming.progress}`;
  const timerLabel = account.type === "HOTP"
    ? "Counter based code"
    : `${preview?.timeRemaining || 0} seconds remaining`;
  const shownCode = codeHidden ? "••••••" : formatCode(currentCode);

  return `
    <article class="otp-card ${isExpiring ? "is-expiring" : ""} ${menuOpen ? "has-open-menu" : ""} ${moveModeActive ? "is-move-mode" : ""}" tabindex="0" data-id="${escapeHtml(account.id)}" data-otp-counter="${currentCounter}" aria-label="${escapeHtml(account.issuer || account.name)} OTP account">
      <div class="card-main">
        <div class="account-icon-ring ${account.type === "HOTP" ? "is-static" : ""}" style="${escapeAttr(iconStyle)}" aria-label="${escapeAttr(timerLabel)}">
          <div class="account-icon ${icon ? "has-custom-icon" : ""}">${icon ? `<img src="${escapeAttr(icon)}" alt="">` : `<span class="account-icon-initial">${escapeHtml(accountIconText(account))}</span>`}</div>
        </div>
        <div class="account-title">
          <div class="issuer-line">
            <h2 class="issuer">${escapeHtml(formatIssuerName(account.issuer))}</h2>
            ${displayName.mode === "next" ? `<span class="account-name">${escapeHtml(accountName)}</span>` : ""}
          </div>
          ${displayName.mode === "below" ? `<p class="account-name">${escapeHtml(accountName)}</p>` : ""}
          <div class="otp-code-line">
            <div class="otp-code ${codeHidden ? "is-hidden-code" : ""} ${isExpiring && !codeHidden && !error ? "is-expiring-code" : ""}">${escapeHtml(shownCode)}</div>
            ${state.settings.showNextCode && preview?.next && !codeHidden ? `<div class="next-otp-code">${escapeHtml(formatCode(preview.next))}</div>` : ""}
          </div>
        </div>
        <div class="card-side" ${moveModeActive ? "" : "data-no-drag"}>
          <div class="card-menu-wrap">
            ${moveModeActive ? `
              <button class="card-move-button" type="button" data-reorder-handle data-id="${escapeAttr(account.id)}" aria-label="Hold to move account" title="Hold to move">
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <circle cx="9" cy="6" r="1.1"></circle>
                  <circle cx="15" cy="6" r="1.1"></circle>
                  <circle cx="9" cy="12" r="1.1"></circle>
                  <circle cx="15" cy="12" r="1.1"></circle>
                  <circle cx="9" cy="18" r="1.1"></circle>
                  <circle cx="15" cy="18" r="1.1"></circle>
                </svg>
              </button>
            ` : `
              ${state.settings.showQuickAutofillAction ? `
                <button class="card-autofill-button" type="button" data-action="autofill" data-id="${escapeAttr(account.id)}" aria-label="Autofill code" title="Autofill">
                  <svg viewBox="1 1 22 22" aria-hidden="true">
                    <path d="M4 6.5h11"></path>
                    <path d="M4 12h8"></path>
                    <path d="M4 17.5h7"></path>
                    <path d="M15.5 15.5l2.3 2.3 4.2-5"></path>
                  </svg>
                </button>
              ` : ""}
              <button class="card-menu-button" type="button" data-menu-toggle data-id="${escapeAttr(account.id)}" aria-pressed="${String(menuOpen)}" aria-label="Account actions">
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M7 8h10"></path>
                  <path d="M7 12h10"></path>
                  <path d="M7 16h10"></path>
                </svg>
              </button>
            `}
          </div>
        </div>
      </div>
      ${error ? `<p class="form-error">${escapeHtml(error.message)}</p>` : ""}
    </article>
  `;
}

function getRingTiming(account, now = Date.now()) {
  if (account.type === "HOTP") return { period: 1, elapsed: 0, progress: 0 };
  const period = Math.max(1, Number(account.period) || 30);
  const elapsed = (now / 1000) % period;
  return {
    period,
    elapsed,
    progress: elapsed / period
  };
}

async function handleAccountClick(event) {
  if (event.target.closest("[data-reorder-handle]")) {
    event.stopPropagation();
    return;
  }
  const menuToggle = event.target.closest("button[data-menu-toggle]");
  if (menuToggle) {
    event.stopPropagation();
    toggleAccountMenu(menuToggle.dataset.id);
    return;
  }
  const button = event.target.closest("button[data-action]");
  if (button) {
    event.stopPropagation();
    return runAccountAction(button.dataset.action, button.dataset.id);
  }

  if (Date.now() < suppressCardCopyUntil) return;
  const card = event.target.closest(".otp-card");
  if (!card || !$("#accountsList").contains(card)) return;
  const account = state.accounts.find((item) => item.id === card.dataset.id);
  if (account) return copyAccountCode(account);
}

async function handleHeaderAccountAction(event) {
  const button = event.target.closest("button[data-card-action]");
  if (!button || button.disabled || !openCardMenuId) return;
  event.stopPropagation();
  return runAccountAction(button.dataset.cardAction, openCardMenuId);
}

async function runAccountAction(action, accountId) {
  closeAccountMenu();
  const account = state.accounts.find((item) => item.id === accountId);
  if (!account) return;

  if (action === "copy") return copyAccountCode(account);
  if (action === "autofill") return autofillAccount(account);
  if (action === "reveal") {
    if (revealCodes.has(account.id)) revealCodes.delete(account.id);
    else revealCodes.add(account.id);
    return renderAccounts();
  }
  if (action === "edit") return editAccount(account);
  if (action === "transfer") return transferAccount(account);
  if (action === "delete") return deleteAccount(account);
}

function transferAccount(account) {
  transferAccountId = account.id;
  showView("transfer");
}

function renderTransferEntry() {
  const account = state.accounts.find((item) => item.id === transferAccountId);
  if (!account) {
    transferAccountId = "";
    transferUri = "";
    showView("dashboard");
    return;
  }

  try {
    transferUri = createOtpAuthUrl(account);
    $("#transferQr").innerHTML = createQrCodeSvg(transferUri);
    $("#transferIssuer").textContent = account.issuer || account.name || "Account";
    $("#transferCopyUri").disabled = false;
  } catch (error) {
    transferUri = "";
    $("#transferQr").innerHTML = "";
    $("#transferIssuer").textContent = account.issuer || account.name || "Account";
    $("#transferCopyUri").disabled = true;
    toast(error.message || "Could not create transfer QR", true);
  }
}

async function copyTransferUri() {
  if (!transferUri) return toast("No transfer URI available", true);
  try {
    await navigator.clipboard.writeText(transferUri);
    toast("URI copied");
  } catch {
    toast("Could not copy URI", true);
  }
}

function handleCardMenuPointerOver(event) {
  if (event.target.closest(".card-menu-button")) menuButtonActive = true;
}

function handleCardMenuPointerOut(event) {
  const button = event.target.closest(".card-menu-button");
  if (!button || button.contains(event.relatedTarget)) return;
  menuButtonActive = false;
}

function handleCardMenuFocusIn(event) {
  if (event.target.closest(".card-menu-button")) menuButtonActive = true;
}

function handleCardMenuFocusOut(event) {
  if (!event.target.closest(".card-menu-button")) return;
  menuButtonActive = false;
}

function toggleAccountMenu(accountId) {
  if (moveModeActive) return;
  openCardMenuId = openCardMenuId === accountId ? "" : accountId;
  syncAccountMenus();
}

function closeAccountMenu() {
  if (!openCardMenuId) return;
  openCardMenuId = "";
  syncAccountMenus();
}

function closeAccountMenuOnOutsideClick(event) {
  if (!openCardMenuId || event.target.closest(".card-menu-wrap") || event.target.closest("#accountActionBar")) return;
  closeAccountMenu();
}

function closeAccountMenuOnEscape(event) {
  if (event.key === "Escape") closeAccountMenu();
}

function syncAccountMenus() {
  $$(".otp-card").forEach((card) => {
    const isOpen = card.dataset.id === openCardMenuId;
    card.classList.toggle("has-open-menu", isOpen);
    $(".card-menu-button", card)?.setAttribute("aria-pressed", String(isOpen));
  });
  renderHeaderAccountActions();
  updateMoveModeButtonState();
}

function renderHeaderAccountActions() {
  const account = visibleAccounts.find((item) => item.id === openCardMenuId) || state.accounts.find((item) => item.id === openCardMenuId);
  const showActions = currentView === "dashboard" && !locked && Boolean(account);
  const actionBar = $("#accountActionBar");
  actionBar.classList.toggle("is-hidden", !showActions);

  if (currentView === "dashboard") {
    $("#dashboardQuickFilters").classList.toggle("is-hidden", showActions);
    $("#moveModeButton").classList.toggle("is-hidden", showActions);
    $("#openOptions").classList.toggle("is-hidden", showActions);
    $("#lockButton").classList.toggle("is-hidden", showActions);
  }

  if (!showActions) {
    updateFloatingAddVisibility();
    return;
  }

  updateFloatingAddVisibility();
}

async function copyAccountCode(account) {
  try {
    const code = await generateOtpPreview(account).then((preview) => preview.current);
    await navigator.clipboard.writeText(code);
    await markAccountUsed(account.id);
    toast("Code copied.");
  } catch (error) {
    toast(error.message, true);
  }
}

async function autofillAccount(account) {
  try {
    const code = await generateOtpPreview(account).then((preview) => preview.current);
    const response = await chrome.runtime.sendMessage({ type: "AUTOFILL_CODE", accountId: account.id, code });
    if (!response?.ok || !response?.filled) throw new Error(response?.error || response?.reason || "No OTP field was found.");
    state = await getState();
    toast("Code autofilled.");
    await renderAccounts();
  } catch (error) {
    toast(error.message, true);
  }
}

async function markAccountUsed(accountId) {
  await updateState((next) => {
    const account = next.accounts.find((item) => item.id === accountId);
    if (account) {
      account.usageCount = Number(account.usageCount || 0) + 1;
      account.lastUsed = Date.now();
      if (account.type === "HOTP") account.counter = Number(account.counter || 0) + 1;
      account.updatedAt = Date.now();
    }
    return next;
  });
  state = await getState();
  await renderAccounts();
}

async function saveManualAccount(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const data = Object.fromEntries(new FormData(form).entries());
  const validation = validateOtpSecret(data.secret, data.type);
  if (!validation.valid) {
    $("#manualError").textContent = validation.message;
    return;
  }
  $("#manualError").textContent = "";
  const iconFile = form.elements.iconFile.files[0];
  const customIcon = form.dataset.customIconData
    ? { type: "custom", data: form.dataset.customIconData, color: form.dataset.customIconColor || "", colorMode: form.dataset.customIconColorMode || "" }
    : (iconFile ? await createCustomIconFromFile(iconFile) : undefined);

  await updateState((next) => {
    const existing = next.accounts.find((item) => item.id === data.id);
    const icon = customIcon || (
      existing?.icon?.type === "custom"
        ? existing.icon
        : createGeneratedIcon(getManualIconColor() || existing?.icon?.color || randomGeneratedIconColor())
    );
    const patch = createAccount({
      ...data,
      url: existing?.url || "",
      groupId: data.groupId || "",
      icon,
      customOrder: existing?.customOrder ?? nextAccountCustomOrder(next.accounts),
      usageCount: Number(existing?.usageCount || 0),
      counter: Number(existing?.counter || existing?.usageCount || 0)
    });
    const index = next.accounts.findIndex((account) => account.id === data.id);
    if (index >= 0) next.accounts[index] = { ...next.accounts[index], ...patch, id: data.id, createdAt: next.accounts[index].createdAt };
    else next.accounts.push(patch);
    return next;
  });
  state = await getState();
  resetManualForm();
  showView("dashboard");
  toast("Account saved.");
  render();
}

function editAccount(account) {
  showView("import");
  showImportMode("manual");
  const form = $("#manualForm");
  form.reset();
  form.dataset.removeIcon = "false";
  delete form.dataset.customIconData;
  delete form.dataset.customIconColor;
  delete form.dataset.customIconColorMode;
  form.elements.id.value = account.id;
  form.elements.name.value = account.name;
  form.elements.issuer.value = account.issuer;
  form.elements.groupId.value = account.groupId || "";
  form.elements.note.value = account.note;
  autoResizeManualNote();
  form.elements.secret.value = account.secret;
  form.elements.type.value = account.type;
  form.elements.hashFunction.value = account.hashFunction;
  form.elements.period.value = account.period;
  form.elements.digits.value = account.digits;
  form.elements.usageCount.value = Number(account.usageCount || 0);
  setSecretVisibility(false);
  updateManualGroupButtonText(account.groupId || "");
  updateManualIconPreview(account);
  $(".manual-advanced", form).open = false;
  syncCustomSelects();
  updateHeaderState();
}

async function deleteAccount(account) {
  await updateState((next) => trashAccounts(next, [account.id]));
  state = await getState();
  toast("Account moved to trash.");
  render();
}

async function openVault() {
  const stored = await getState();
  const current = removeExpiredTrash(stored);
  return ensureAccountIconMetadata(current === stored ? stored : await saveState(current));
}

async function changeTrash(change) {
  await updateState(change);
  await reloadSyncedVault();
}

function renderTrashIcon(account) {
  const image = account.icon?.type === "custom" ? account.icon.data : "";
  if (image) return `<img class="trash-avatar" src="${escapeAttr(image)}" alt="">`;
  return `<span class="trash-avatar" style="background:${escapeAttr(accountIconColor(account))}" aria-hidden="true">${escapeHtml(accountIconText(account))}</span>`;
}

async function commitOrder(orderedIds, scopeIds) {
  state.accounts = applyCustomOrder(state.accounts, orderedIds, scopeIds);
  await saveState(state);
  state = await getState();
  $("#reorderLive").textContent = "Custom order saved.";
  await renderAccounts();
}

function installReorderController() {
  reorderController?.destroy();
  reorderController = new PointerReorderController({
    container: $("#accountsList"),
    itemSelector: ".otp-card",
    handleSelector: ".card-move-button",
    enabled: $("#sortMode").value === SORT_MODES.CUSTOM && moveModeActive,
    holdDelay: moveModeActive ? 90 : 260,
    liveRegion: $("#reorderLive"),
    onCommit: (orderedIds) => {
      suppressCardCopyUntil = Date.now() + 600;
      return commitOrder(orderedIds, visibleAccounts.map((account) => account.id));
    }
  });
}

async function parseUrlImports() {
  const parsed = parseOtpEntriesFromText($("#otpUrlsInput").value);
  await importUrlEntriesDirectly(parsed);
}

async function importQrImages(event) {
  await importQrImageFiles([...event.target.files]);
  event.target.value = "";
}

async function importQrImageFiles(files) {
  const allEntries = [];
  const allErrors = [];
  for (const file of files) {
    try {
      const parsed = await decodeQrImageFile(file);
      allEntries.push(...parsed.entries);
      allErrors.push(...parsed.errors);
    } catch (error) {
      allErrors.push({ value: file.name, message: error.message });
    }
  }
  await importQrEntriesDirectly({ entries: allEntries, errors: allErrors });
}

function handleQrImageDrag(event) {
  event.preventDefault();
  event.stopPropagation();
  $("#qrImageDropZone").classList.add("is-dragging");
}

function handleQrImageDragLeave(event) {
  event.preventDefault();
  event.stopPropagation();
  if (!event.currentTarget.contains(event.relatedTarget)) {
    $("#qrImageDropZone").classList.remove("is-dragging");
  }
}

async function handleQrImageDrop(event) {
  event.preventDefault();
  event.stopPropagation();
  $("#qrImageDropZone").classList.remove("is-dragging");
  const files = [...(event.dataTransfer?.files || [])].filter((file) => file.type.startsWith("image/"));
  if (!files.length) return toast("Drop a QR image file", true);
  await importQrImageFiles(files);
}

async function startScanner() {
  try {
    stopScannerIfRunning();
    stopScanner = await startQrCameraScan($("#qrVideo"), (parsed) => {
      showImportPreview(parsed);
      stopScannerIfRunning();
    }, (error) => toast(error.message, true));
    toast("Camera scanner started.");
  } catch (error) {
    toast(error.message, true);
  }
}

async function startQrAreaScanFromPopup() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id || !isScannablePage(tab.url)) {
      throw new Error("Open a webpage with a QR code first.");
    }
    try {
      // The background only listens to a scan in this tab, and only for a few minutes.
      await sessionSet({ [SCAN_KEY]: { tabId: tab.id, at: Date.now() } });
      await chrome.scripting.insertCSS({ target: { tabId: tab.id }, files: ["/src/content/qr-area-scan.css"] });
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: (theme) => {
          window.__photonQrScanTheme = theme;
        },
        args: [createQrScanTheme()]
      });
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["/src/vendor/jsQR.js", "/src/content/qr-area-scan.js"] });
    } catch {
      throw new Error("Photon cannot scan QR codes on this page.");
    }
    setTimeout(() => window.close(), 80);
  } catch (error) {
    toast(error.message, true);
  }
}

function stopScannerIfRunning() {
  if (stopScanner) {
    stopScanner();
    stopScanner = null;
    toast("Camera scanner stopped.");
  }
}

function showImportPreview(parsed) {
  pendingImports = parsed.entries;
  $("#importPreview").classList.toggle("is-hidden", pendingImports.length === 0 && parsed.errors.length === 0);
  $("#previewList").innerHTML = [
    ...pendingImports.map((account, index) => `
      <label class="preview-item">
        <input type="checkbox" checked data-preview-index="${index}">
        <strong>${escapeHtml(account.issuer || "Unknown issuer")}</strong>
        <span>${escapeHtml(account.name || "No account name")} · ${escapeHtml(account.type)}</span>
      </label>
    `),
    ...parsed.errors.map((error) => `<div class="preview-item"><strong>Could not parse</strong><span>${escapeHtml(error.message)}</span></div>`)
  ].join("");
}

async function importPreviewedAccounts() {
  const checkedIndexes = $$("[data-preview-index]:checked", $("#previewList")).map((input) => Number(input.dataset.previewIndex));
  if (!checkedIndexes.length) return toast("Select at least one account.", true);
  await updateState((next) => {
    const existing = new Set(next.accounts.map((account) => `${account.issuer.toLowerCase()}|${account.name.toLowerCase()}|${account.secret.toUpperCase()}`));
    const usedIconColors = generatedIconColorSet(next.accounts);
    for (const index of checkedIndexes) {
      const candidate = pendingImports[index];
      const key = `${candidate.issuer.toLowerCase()}|${candidate.name.toLowerCase()}|${candidate.secret.toUpperCase()}`;
      if (!existing.has(key)) {
        const icon = candidate.icon?.type === "custom"
          ? candidate.icon
          : createGeneratedIcon(randomGeneratedIconColor(usedIconColors));
        if (icon.type === "generated" && icon.color) usedIconColors.add(icon.color.toLowerCase());
        next.accounts.push(createAccount({
          ...candidate,
          customOrder: nextAccountCustomOrder(next.accounts),
          icon
        }));
        existing.add(key);
      }
    }
    return next;
  });
  state = await getState();
  pendingImports = [];
  $("#importPreview").classList.add("is-hidden");
  $("#otpUrlsInput").value = "";
  toast("Accounts imported.");
  showView("dashboard");
  render();
}

async function importQrEntriesDirectly(parsed) {
  const result = await importParsedEntriesDirectly(parsed);
  handleDirectImportResult(result, "No OTP account found in QR image");
}

async function importUrlEntriesDirectly(parsed) {
  const result = await importParsedEntriesDirectly(parsed);
  $("#otpUrlsInput").value = "";
  handleDirectImportResult(result, "No OTP account found in pasted URLs");
}

async function importParsedEntriesDirectly(parsed) {
  const text = parsed.entries.map(createOtpAuthUrlFromEntry).join("\n");
  let result = { importedCount: 0, duplicateCount: 0, errorCount: parsed.errors.length, foundCount: parsed.entries.length, firstError: parsed.errors[0]?.message || "" };
  if (text) {
    await updateState((next) => {
      result = importQrTextIntoState(next, text);
      result.errorCount += parsed.errors.length;
      result.firstError = parsed.errors[0]?.message || "";
      return next;
    });
    state = await getState();
  }
  $("#importPreview").classList.add("is-hidden");
  pendingImports = [];
  render();
  return result;
}

function handleDirectImportResult(result, emptyMessage) {
  if (result.importedCount > 0) {
    toast(result.importedCount === 1 ? "Account added successfully" : `${result.importedCount} accounts added successfully`);
    showView("dashboard");
    return;
  }
  if (result.duplicateCount > 0) return toast("This account is already saved", true);
  toast(result.firstError || emptyMessage, true);
}

function createOtpAuthUrlFromEntry(account) {
  const issuer = encodeURIComponent(account.issuer || "Photon");
  const name = encodeURIComponent(account.name || account.issuer || "Account");
  const type = account.type === "HOTP" ? "hotp" : "totp";
  const params = new URLSearchParams({
    secret: account.secret,
    issuer: account.issuer || "Photon",
    algorithm: account.hashFunction || "SHA1",
    digits: String(account.digits || 6)
  });
  if (account.type === "HOTP") params.set("counter", String(account.counter || account.usageCount || 0));
  else params.set("period", String(account.period || 30));
  return `otpauth://${type}/${issuer}:${name}?${params.toString()}`;
}

function populateGroups() {
  const selected = $("#groupFilter").value || "all";
  $("#groupFilter").innerHTML = [
    `<option value="all">All accounts</option>`,
    ...state.groups.map((group) => `<option value="${escapeAttr(group.id)}">${escapeHtml(group.name)}</option>`)
  ].join("");
  $("#groupFilter").value = [...$("#groupFilter").options].some((option) => option.value === selected) ? selected : "all";
  $("#groupNames").innerHTML = state.groups.map((group) => `<option value="${escapeAttr(group.name)}"></option>`).join("");
  syncCustomSelect($("#groupFilter"));
  updateQuickFilterState();
}

function updateQuickFilterState() {
  const group = $("#groupFilter");
  const sort = $("#sortMode");
  if (!group || !sort) return;
  const groupText = group.selectedOptions[0]?.textContent || "All accounts";
  const sortText = sort.selectedOptions[0]?.textContent || "Custom";
  group.parentElement.title = `Group: ${groupText}`;
  sort.parentElement.title = `Order: ${sortText}`;
  group.parentElement.classList.toggle("is-active", group.value !== "all");
  sort.parentElement.classList.toggle("is-active", sort.value !== SORT_MODES.CUSTOM);
}

async function saveSortMode(event) {
  state.settings.sortMode = event.target.value;
  if (state.settings.sortMode !== SORT_MODES.CUSTOM) moveModeActive = false;
  await saveState(state);
  updateQuickFilterState();
  updateMoveModeButtonState();
  renderAccounts();
}

function showView(viewName) {
  closeAccountMenu();
  if (viewName !== "dashboard") moveModeActive = false;
  currentView = viewName;
  syncViewStyles();
  if (viewName !== "settings") settingsBackTarget = "";
  if (viewName !== "settings") currentSettingsPanel = "menu";
  if (viewName !== "import") currentImportMode = "menu";
  $("#dashboardView").classList.toggle("is-hidden", viewName !== "dashboard");
  $("#transferView").classList.toggle("is-hidden", viewName !== "transfer");
  $("#importView").classList.toggle("is-hidden", viewName !== "import");
  $("#settingsView").classList.toggle("is-hidden", viewName !== "settings");
  $("#backButton").classList.toggle("is-hidden", viewName === "dashboard");
  $("#dashboardQuickFilters").classList.toggle("is-hidden", viewName !== "dashboard");
  $("#moveModeButton").classList.toggle("is-hidden", viewName !== "dashboard");
  updateFloatingAddVisibility();
  $$("[data-top-view]").forEach((button) => {
    const active = button.dataset.topView === viewName;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-pressed", String(active));
  });
  if (viewName === "settings") {
    showSettingsPanel("menu");
    populatePopupSettings();
    renderPopupSettingsLists();
  } else if (viewName === "import") {
    showImportMode("menu", { updateHeader: false });
    updateHeaderState();
  } else if (viewName === "transfer") {
    renderTransferEntry();
    updateHeaderState();
  } else {
    transferAccountId = "";
    transferUri = "";
    updateHeaderState();
    focusSearchIfEnabled();
  }
}

function updateFloatingAddVisibility() {
  const shouldShow = currentView === "dashboard" && !locked && state.accounts.length > 0 && !openCardMenuId && !moveModeActive;
  $("#importButton").classList.toggle("is-hidden", !shouldShow);
}

async function toggleMoveMode() {
  if (locked || currentView !== "dashboard" || !state.accounts.length) return;
  closeAccountMenu();
  moveModeActive = !moveModeActive;
  if (moveModeActive && $("#sortMode").value !== SORT_MODES.CUSTOM) {
    $("#sortMode").value = SORT_MODES.CUSTOM;
    state.settings.sortMode = SORT_MODES.CUSTOM;
    state = await saveState(state);
    syncCustomSelects();
    updateQuickFilterState();
  }
  updateMoveModeButtonState();
  await renderAccounts();
}

function updateMoveModeButtonState() {
  const button = $("#moveModeButton");
  const show = currentView === "dashboard" && !locked && state.accounts.length > 0 && !openCardMenuId;
  if (!show && moveModeActive) moveModeActive = false;
  button.classList.toggle("is-hidden", !show);
  button.classList.toggle("is-active", moveModeActive);
  button.setAttribute("aria-pressed", String(moveModeActive));
  button.title = moveModeActive ? "Exit move mode" : "Move items";
  button.setAttribute("aria-label", button.title);
  updateFloatingAddVisibility();
}

function showImportMode(mode, options = {}) {
  currentImportMode = mode;
  const showMenu = mode === "menu";
  $("#importMenu").classList.toggle("is-hidden", !showMenu);
  $$(".import-tab").forEach((button) => button.classList.toggle("is-active", !showMenu && button.dataset.importMode === mode));
  $$("[data-import-panel]").forEach((panel) => {
    panel.classList.toggle("is-hidden", showMenu || panel.dataset.importPanel !== mode);
  });
  if (showMenu) $("#importPreview").classList.add("is-hidden");
  if (options.updateHeader !== false) updateHeaderState();
}

function handleImportModeClick(mode) {
  if (mode === "scan") {
    startQrAreaScanFromPopup();
    return;
  }
  if (mode === "manual") resetManualForm();
  showImportMode(mode);
}

async function openExternalUrl(url) {
  try {
    const target = new URL(url);
    if (target.protocol !== "https:") throw new Error("Unsupported link");
    if (globalThis.chrome?.tabs?.create) {
      await chrome.tabs.create({ url: target.href });
      return;
    }
    window.open(target.href, "_blank", "noopener");
  } catch {
    toast("Could not open the link", true);
  }
}

function showSettingsPanel(panelName) {
  currentSettingsPanel = panelName;
  const showMenu = panelName === "menu";
  $("#settingsMenu").classList.toggle("is-hidden", !showMenu);
  $("#settingsPanelHeader").classList.add("is-hidden");
  $$("[data-settings-panel-content]").forEach((panel) => {
    panel.classList.toggle("is-hidden", showMenu || panel.dataset.settingsPanelContent !== panelName);
  });
  $("#settingsPanelTitle").textContent = settingsPanelTitle(panelName);
  updateHeaderState();
  closePinModal();
  if (panelName === "drive") refreshDrivePanel();
  if (panelName === "trash") openTrashPanel();
}

function handleTopBack() {
  if (currentView === "settings" && currentSettingsPanel === "import" && settingsBackTarget === "dashboard") {
    settingsBackTarget = "";
    showView("dashboard");
    return;
  }
  if (currentView === "settings" && currentSettingsPanel === "import-files") {
    showSettingsPanel("import");
    return;
  }
  if (currentView === "settings" && currentSettingsPanel !== "menu") {
    showSettingsPanel("menu");
    return;
  }
  if (currentView === "import" && (currentImportMode === "image" || currentImportMode === "urls")) {
    showView("settings");
    showSettingsPanel("import");
    return;
  }
  if (currentView === "import" && currentImportMode === "manual" && isEditingManualEntry()) {
    resetManualForm();
    showView("dashboard");
    return;
  }
  if (currentView === "import" && currentImportMode !== "menu") {
    showImportMode("menu");
    return;
  }
  if (currentView === "transfer") {
    showView("dashboard");
    return;
  }
  showView("dashboard");
}

function updateHeaderState() {
  const isSettingsDetail = currentView === "settings" && currentSettingsPanel !== "menu";
  const isImportDetail = currentView === "import" && currentImportMode !== "menu";
  const isTransferView = currentView === "transfer";
  const isManualEntry = currentView === "import" && currentImportMode === "manual";
  const isEditingEntry = isManualEntry && isEditingManualEntry();
  const isQrImageImport = currentView === "import" && currentImportMode === "image";
  const isOtpUrlImport = currentView === "import" && currentImportMode === "urls";
  const hasHeaderAction = isManualEntry || isOtpUrlImport;
  const isContextTitle = currentView !== "dashboard";
  const isImportMenu = currentView === "import" && currentImportMode === "menu";
  const isSettingsMenu = currentView === "settings" && currentSettingsPanel === "menu";
  const title = isSettingsDetail
    ? settingsPanelTitle(currentSettingsPanel)
    : isImportDetail
      ? importModeTitle(currentImportMode)
      : isTransferView
        ? "Transfer account"
        : isImportMenu
          ? "Add account"
          : isSettingsMenu
            ? "Settings"
            : "Photon";
  const backTitle = isSettingsDetail
    ? (currentSettingsPanel === "import-files" ? "Back to Import" : "Back to settings")
    : (isQrImageImport || isOtpUrlImport)
      ? "Back to Import"
      : (isImportDetail && !isEditingEntry)
        ? "Back to import options"
        : "Back to codes";
  // Only the code page has icons on the right of its header.
  for (const id of ["#openOptions", "#lockButton", "#moveModeButton"]) {
    $(id).classList.toggle("is-hidden", currentView !== "dashboard");
  }
  const saveLabel = isOtpUrlImport ? "Import accounts" : isEditingEntry ? "Save changes" : "Save account";
  $("#manualHeaderSave").classList.toggle("is-hidden", !hasHeaderAction);
  $("#manualHeaderSave").textContent = saveLabel;
  $("#manualHeaderSave").title = saveLabel;
  $("#manualHeaderSave").setAttribute("aria-label", saveLabel);
  $("#homeButton").classList.toggle("is-context-title", isContextTitle);
  $("#homeButton").title = isContextTitle ? title : "Photon Authenticator";
  $("#homeButton").removeAttribute("aria-label");
  $("#backButton").title = backTitle;
  $("#backButton").setAttribute("aria-label", backTitle);
  $("#brandTitle").textContent = title;
  $("#tabContext").textContent = "AUTHENTICATOR";
  renderHeaderAccountActions();
  updateMoveModeButtonState();
}

function isEditingManualEntry() {
  return Boolean($("#manualForm")?.elements?.id?.value);
}

function importModeTitle(mode) {
  if (mode === "manual") {
    return isEditingManualEntry() ? "Edit account" : "New account";
  }
  return {
    scan: "Scan QR code",
    image: "Import QR images",
    urls: "Import otpauth links"
  }[mode] || "Add account";
}

function isScannablePage(url) {
  try {
    const protocol = new URL(url).protocol;
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}

function createQrScanTheme() {
  const mode = state.settings.theme?.mode || "system";
  let resolvedMode = mode;
  if (mode === "system") {
    resolvedMode = window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }
  const accent = state.settings.theme?.accentColors?.[resolvedMode] || state.settings.theme?.accentColors?.[mode] || "#66e3a1";
  return { mode: resolvedMode, accent };
}

function settingsPanelTitle(panelName) {
  return {
    appearance: "Appearance",
    security: "Security",
    groups: "Groups",
    import: "Import",
    "import-files": "Import backup file",
    export: "Export",
    drive: "Google Drive",
    trash: "Trash",
    about: "About"
  }[panelName] || "Settings";
}

function focusSearchIfEnabled() {
  if (!locked && currentView === "dashboard" && state.settings.autoFocusSearch) {
    setTimeout(() => $("#searchInput")?.focus(), 60);
  }
}

function populatePopupSettings() {
  $("#settingsThemeMode").value = state.settings.theme.mode;
  $("#settingsPopupWidthMode").value = state.settings.popupWidth.mode;
  $("#settingsNameDisplay").value = state.settings.accountNameDisplayMode;
  $("#settingsHideCodes").checked = Boolean(state.settings.hideCodesByDefault);
  $("#settingsShowNextCode").checked = Boolean(state.settings.showNextCode);
  $("#settingsAutoFocusSearch").checked = Boolean(state.settings.autoFocusSearch);
  $("#settingsShowQuickAutofill").checked = Boolean(state.settings.showQuickAutofillAction);
  populateLockSettings();
}

function handleSettingsAutoInput(event) {
  const target = event.target;
  if (!(target instanceof HTMLInputElement)) return;
  if (target.type === "color") {
    queueSettingsAutoSave();
  }
}

function handleSettingsAutoSave(event) {
  const target = event.target;
  if (!(target instanceof HTMLInputElement || target instanceof HTMLSelectElement)) return;
  if (target.id === "popupBackupFile" || target.id === "popupImportPassword" || target.id === "popupBackupPassword") return;
  if (target.closest("#pinForm")) return;
  if (target.closest("[data-settings-panel-content='drive'], [data-settings-panel-content='trash']")) return;
  if (target.id === "settingsLockEnabled") return changeRequirePin(target);
  if (target.id === "settingsBiometricEnabled") return changePasskey(target);
  if (target.id === "settingsLockDuration") return changeLockDuration(target);
  queueSettingsAutoSave(120);
}

function queueSettingsAutoSave(delay = 250) {
  clearTimeout(settingsSaveTimer);
  updateSettingsSaveStatus("Saving...");
  settingsSaveTimer = setTimeout(() => savePopupSettings({ silent: true }), delay);
}

function populateLockSettings() {
  $("#settingsLockEnabled").checked = lock.hasPin || pinMode === "new";
  $("#changePinRow").classList.toggle("is-hidden", !lock.hasPin && !lock.needsUpgrade);
  $("#settingsBiometricEnabled").checked = lock.hasPasskey;
  $("#settingsLockDuration").value = lock.duration;
  $("#lockUpgradeNotice").classList.toggle("is-hidden", !lock.needsUpgrade);
  syncCustomSelects();
  updateLockButtonState();
}

// Runs one change to the lock, then shows the lock as it really is now.
async function changeLock(change, message, showError = (text) => toast(text, true)) {
  try {
    const { passkeyRemoved } = (await change()) || {};
    toast(passkeyRemoved ? "PIN saved. Turn your passkey on again." : message);
    return true;
  } catch (error) {
    showError(error.message);
    return false;
  } finally {
    lock = await getLockInfo();
    populateLockSettings();
  }
}

// "new" sets the first PIN and "change" replaces it.
function openPinModal(mode) {
  const changing = mode === "change";
  pinMode = mode;
  $("#pinModalTitle").textContent = changing ? "Change PIN" : "Set PIN";
  $("#settingsOldPinField").classList.toggle("is-hidden", !changing);
  $("#pinModal").classList.remove("is-hidden");
  requestAnimationFrame(() => $(changing ? "#settingsOldPin" : "#settingsPin").focus());
}

function closePinModal() {
  pinMode = "";
  $("#pinModal").classList.add("is-hidden");
  $("#pinForm").reset();
  showPinError("");
  // The switch goes back if no PIN was saved.
  $("#settingsLockEnabled").checked = lock.hasPin;
}

function showPinError(message) {
  $("#pinError").textContent = message;
}

async function savePinSettings(event) {
  event.preventDefault();
  const changing = pinMode === "change";
  const oldPin = $("#settingsOldPin").value.trim();
  const pin = $("#settingsPin").value.trim();
  const confirmation = $("#settingsPinConfirm").value.trim();
  const button = $("#savePinButton");
  if (button.disabled) return;
  showPinError("");
  button.disabled = true;
  button.textContent = "Saving...";
  const saved = await changeLock(async () => {
    if (changing && !oldPin) throw new Error("Enter your old PIN.");
    if (!pin) throw new Error("Enter a new PIN.");
    if (!confirmation) throw new Error("Enter PIN again to confirm.");
    if (pin !== confirmation) throw new Error("PIN entries do not match.");
    return changing ? changePin(oldPin, pin) : setPin(pin);
  }, changing ? "PIN changed." : "PIN saved.", showPinError);
  if (saved) closePinModal();
  button.disabled = false;
  button.textContent = "Save";
}

// The lock is only on once a PIN is saved. Until then, the switch just opens the window for it.
function changeRequirePin(toggle) {
  if (toggle.checked) return openPinModal("new");
  if (lock.hasPin) return changeLock(removeLock, lock.hasPasskey ? "PIN and passkey are off." : "PIN is off.");
}

function changeLockDuration(select) {
  return changeLock(() => setLockDuration(select.value), "Settings saved.");
}

async function changePasskey(toggle) {
  const turnOn = toggle.checked;
  // Shows the old state until the change is done, so canceling is safe.
  toggle.checked = !turnOn;
  toggle.disabled = true;
  await changeLock(async () => {
    if (lock.needsUpgrade) throw new Error("Set your PIN again first.");
    if (!turnOn) return removePasskey();
    try {
      await setUpPasskey();
    } catch (error) {
      throw new Error(biometricErrorMessage(error));
    }
  }, turnOn ? "Passkey unlock is ready." : "Passkey removed.");
  toggle.disabled = false;
}

function updateLockButtonState() {
  $("#lockButton").disabled = locked || !lock.enabled;
}

// The background follows open popups, to lock "immediately" when the last one closes. The browser
// stops the background now and then, so connect again when that happens.
function connectToWorker() {
  if (!globalThis.chrome?.runtime?.connect) return;
  try {
    popupPort = chrome.runtime.connect({ name: "photon-popup" });
    popupPort.onDisconnect.addListener(() => setTimeout(connectToWorker, 200));
  } catch {
    popupPort = null;
  }
}

// After an update the old background may still be running.
function checkWorkerVersion() {
  chrome.runtime?.sendMessage?.({ type: "PHOTON_PING_LOCK_SYNC" })
    .then((response) => {
      if (response?.ok && response.version !== 8) chrome.runtime.reload();
    })
    .catch(() => {});
}

// Auto-lock counts from the last time Photon was used, also while it is open.
function watchLock() {
  for (const type of ["pointermove", "pointerdown", "keydown", "wheel"]) {
    document.addEventListener(type, () => {
      if (locked || Date.now() - lastActivityAt < 2000) return;
      lastActivityAt = Date.now();
      noteActivity().catch(() => {});
    }, { passive: true, capture: true });
  }
  globalThis.chrome?.storage?.onChanged?.addListener((changes, areaName) => {
    if (areaName === "session" && SESSION_LOCK_KEY in changes) checkLock().catch(() => {});
  });
  setInterval(() => checkLock().catch(() => {}), 1000);
}

async function checkLock() {
  if (locked || !(await isLocked())) return;
  await lockVault();
  showLockScreen();
}

// Loads the page anew, so that no secret or code stays behind in its memory.
function showLockScreen() {
  if (locked) return;
  locked = true;
  sessionStorage.setItem("photon:toast", "Vault locked.");
  location.reload();
}

function showWaitingToast() {
  const message = sessionStorage.getItem("photon:toast");
  sessionStorage.removeItem("photon:toast");
  if (openError) toast(openError, true);
  else if (message) toast(message);
}

// Everything that has to wait until the vault is open.
async function afterOpen() {
  noteActivity().catch(() => {});
  try {
    popupPort?.postMessage({ type: "POPUP_UNLOCKED" });
  } catch {
    // The background was just stopped. The next sync picks up the changes.
  }
  const added = await importWaitingScans().catch(() => 0);
  if (!added) return;
  state = await getState();
  render();
  toast(added === 1 ? "The account you scanned was added." : `${added} scanned accounts were added.`);
}

async function finishUnlock({ passkeyRemoved = false } = {}) {
  lock = await getLockInfo();
  state = await openVault();
  locked = false;
  setInitialControls();
  render();
  loadDriveStatus();
  if (lock.needsUpgrade) {
    showView("settings");
    showSettingsPanel("security");
    openPinModal("new");
  }
  toast(passkeyRemoved ? "Vault unlocked. Turn your passkey on again in Settings." : "Vault unlocked.");
  await afterOpen();
}

function updateBiometricUnlockState() {
  const canUseBiometric = lock.hasPasskey;
  const useBiometricOnly = canUseBiometric && !lock.hasPin;
  const button = $("#biometricUnlock");
  $("#unlockForm").classList.toggle("is-biometric-only", useBiometricOnly);
  button.classList.toggle("is-hidden", !canUseBiometric);
  button.disabled = !canUseBiometric;
  button.title = useBiometricOnly ? "Unlock with passkey" : "Use passkey unlock";
  button.setAttribute("aria-label", button.title);
}

async function savePopupSettings({ silent = false } = {}) {
  try {
    state.settings.theme = {
      mode: $("#settingsThemeMode").value,
      accentColors: state.settings.theme.accentColors
    };
    state.settings.popupWidth = {
      mode: $("#settingsPopupWidthMode").value,
      custom: state.settings.popupWidth.custom || 460
    };
    state.settings.accountNameDisplayMode = $("#settingsNameDisplay").value;
    state.settings.hideCodesByDefault = $("#settingsHideCodes").checked;
    state.settings.showNextCode = $("#settingsShowNextCode").checked;
    state.settings.autoFocusSearch = $("#settingsAutoFocusSearch").checked;
    state.settings.showQuickAutofillAction = $("#settingsShowQuickAutofill").checked;
    state.settings.enableClickHoldReorder = true;
    state = await saveState(state);
    applyTheme(state.settings);
    renderPopupSettingsLists();
    await renderAccounts();
    updateSettingsSaveStatus("Saved");
    if (!silent) toast("Settings saved.");
  } catch (error) {
    updateSettingsSaveStatus("Not saved");
    toast(error.message, true);
  }
}

function updateSettingsSaveStatus(message) {
  const status = $("#settingsSaveStatus");
  if (!status) return;
  status.textContent = message;
  if (message !== "Saving...") {
    clearTimeout(updateSettingsSaveStatus.timer);
    updateSettingsSaveStatus.timer = setTimeout(() => {
      status.textContent = "Auto-saves";
    }, 1800);
  }
}

// Asks inside the popup. Firefox would show confirm() outside it, and clicking there closes the popup.
function askFirst({ title, text, action }) {
  const modal = $("#askModal");
  $("#askTitle").textContent = title;
  $("#askText").textContent = text;
  $("#askConfirm").textContent = action;
  modal.classList.remove("is-hidden");
  $("#askCancel").focus();
  return new Promise((resolve) => {
    modal.onclick = (event) => {
      if (!event.target.closest("button") && event.target !== modal) return;
      modal.onclick = null;
      modal.classList.add("is-hidden");
      resolve(event.target.id === "askConfirm");
    };
  });
}

async function createPopupGroup(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const name = new FormData(form).get("groupName").trim();
  if (!name) return toast("Enter a group name.", true);
  if (state.groups.some((group) => group.name.toLowerCase() === name.toLowerCase())) return toast("Group already exists.", true);
  state.groups.push(createGroup({ name }, state.groups.length));
  state = await saveState(state);
  form.reset();
  populateGroups();
  renderPopupSettingsLists();
  await renderAccounts();
  toast("Group created");
}

async function handlePopupGroupClick(event) {
  const button = event.target.closest("button[data-group-action]");
  if (!button) return;
  const group = state.groups.find((item) => item.id === button.dataset.groupId);
  if (!group) return;
  if (button.dataset.groupAction === "rename") {
    openPopupGroupRenameModal(group);
    return;
  } else if (button.dataset.groupAction === "delete") {
    const confirmed = await askFirst({
      title: `Delete the group "${group.name}"`,
      text: "Its accounts are kept and moved out of the group.",
      action: "Delete group"
    });
    if (!confirmed) return;
    state.groups = state.groups.filter((item) => item.id !== group.id);
    state.accounts = state.accounts.map((account) => account.groupId === group.id ? { ...account, groupId: "", updatedAt: Date.now() } : account);
  }
  state = await saveState(state);
  populateGroups();
  renderPopupSettingsLists();
  await renderAccounts();
  toast("Group deleted");
}

function openPopupGroupRenameModal(group) {
  pendingPopupRenameGroupId = group.id;
  const form = $("#popupRenameGroupForm");
  form.elements.renameGroupName.value = group.name;
  $("#popupRenameGroupModal").classList.remove("is-hidden");
  requestAnimationFrame(() => {
    form.elements.renameGroupName.focus();
    form.elements.renameGroupName.select();
  });
}

function closePopupGroupRenameModal() {
  pendingPopupRenameGroupId = "";
  $("#popupRenameGroupModal").classList.add("is-hidden");
  $("#popupRenameGroupForm").reset();
}

function closePopupGroupRenameModalOnBackdrop(event) {
  if (event.target.id === "popupRenameGroupModal") closePopupGroupRenameModal();
}

async function savePopupGroupRename(event) {
  event.preventDefault();
  const group = state.groups.find((item) => item.id === pendingPopupRenameGroupId);
  if (!group) return closePopupGroupRenameModal();
  const name = new FormData(event.currentTarget).get("renameGroupName").trim();
  if (!name) return toast("Enter a group name.", true);
  const duplicate = state.groups.some((item) => item.id !== group.id && item.name.toLowerCase() === name.toLowerCase());
  if (duplicate) return toast("Group already exists.", true);
  if (name === group.name) {
    closePopupGroupRenameModal();
    return;
  }
  group.name = name;
  group.updatedAt = Date.now();
  state = await saveState(state);
  closePopupGroupRenameModal();
  populateGroups();
  renderPopupSettingsLists();
  await renderAccounts();
  toast("Group renamed.");
}

function renderPopupSettingsLists() {
  renderPopupGroups();
  renderTrash(state.trash);
}

function renderPopupGroups() {
  $("#popupGroupsList").innerHTML = state.groups.length
    ? state.groups.map((group) => `
      <div class="settings-row">
        <div class="settings-row-main">
          <div><strong>${escapeHtml(group.name)}</strong><span>${countAccounts(group.id) === 1 ? "1 account" : `${countAccounts(group.id)} accounts`}</span></div>
          <div class="settings-row-actions">
            <button class="btn btn-ghost btn-sm" type="button" data-group-action="rename" data-group-id="${escapeAttr(group.id)}">Rename</button>
            <button class="btn btn-danger btn-sm" type="button" data-group-action="delete" data-group-id="${escapeAttr(group.id)}">Delete</button>
          </div>
        </div>
      </div>
    `).join("")
    : `<div class="settings-empty">No groups yet. Create one above to organise your accounts.</div>`;
}

async function downloadPopupPlainBackup() {
  const backup = createPlainBackup(state);
  downloadJson(backup, backupFilename(false));
  state.backupMetadata.lastExportAt = Date.now();
  state = await saveState(state);
  toast("Plain export downloaded.");
}

async function downloadPopupEncryptedBackup() {
  try {
    const backup = await createEncryptedBackup(state, $("#popupBackupPassword").value);
    downloadJson(backup, backupFilename(true));
    state.backupMetadata.lastExportAt = Date.now();
    state = await saveState(state);
    toast("Encrypted export downloaded.");
  } catch (error) {
    toast(error.message, true);
  }
}

async function previewPopupBackupFile(event) {
  const file = event.target.files[0];
  event.target.value = "";
  if (!file) return;
  await previewPopupImportFile(file);
}

async function previewPopupImportFile(file) {
  clearPendingPopupImport();
  if (!isSupportedPopupImportFile(file)) {
    setPopupImportPreviewEmpty();
    toast("This file type not supported. Import only json or txt file.", true);
    return;
  }

  try {
    const text = await file.text();
    if (isTextOtpImportFile(file)) {
      const parsed = parseOtpEntriesFromText(text);
      $("#popupRestorePreview").classList.remove("is-hidden", "is-error");
      pendingTextFileImport = parsed;
      $("#popupRestorePreview").innerHTML = `
          <div class="restore-card-content">
            <strong>Ready to import</strong>
          <span>${parsed.entries.length} OTP entr${parsed.entries.length === 1 ? "y" : "ies"} found${parsed.errors.length ? `, ${parsed.errors.length} invalid entr${parsed.errors.length === 1 ? "y" : "ies"}` : ""}</span>
        </div>
        <button id="popupImportTextNow" class="btn btn-primary btn-sm" type="button">Import</button>
      `;
      return;
    }

    const payload = await parseBackupFile(text, $("#popupImportPassword").value);
    const preview = previewRestoreBackup(state, payload);
    pendingRestore = payload;
    $("#popupRestorePreview").classList.remove("is-hidden", "is-error");
    $("#popupRestorePreview").innerHTML = `
      <div class="restore-card-content">
        <strong>Ready to import</strong>
        <span>${preview.accountCount} accounts, ${preview.groupCount} groups, ${preview.duplicateCount} duplicates detected</span>
      </div>
      <button id="popupRestoreNow" class="btn btn-primary btn-sm" type="button">Import</button>
    `;
  } catch (error) {
    clearPendingPopupImport();
    setPopupImportPreviewMessage(error.message, true);
  }
}

async function restorePopupBackupClick(event) {
  if (event.target.id === "popupImportTextNow" && pendingTextFileImport) {
    const result = await importParsedEntriesDirectly(pendingTextFileImport);
    clearPendingPopupImport();
    setPopupImportPreviewEmpty();
    return handleDirectImportResult(result, "No OTP account found in text file");
  }

  if (event.target.id !== "popupRestoreNow" || !pendingRestore) return;
  state = restoreBackup(state, pendingRestore, $("#popupRestoreMode").value);
  state = await saveState(state);
  state = await ensureAccountIconMetadata(state);
  clearPendingPopupImport();
  setPopupImportPreviewEmpty();
  populateGroups();
  renderPopupSettingsLists();
  await renderAccounts();
  toast("Import successful");
}

function handlePopupImportFileDrag(event) {
  event.preventDefault();
  event.stopPropagation();
  $("#popupBackupFileDropZone").classList.add("is-dragging");
}

function handlePopupImportFileDragLeave(event) {
  event.preventDefault();
  event.stopPropagation();
  if (!event.currentTarget.contains(event.relatedTarget)) {
    $("#popupBackupFileDropZone").classList.remove("is-dragging");
  }
}

async function handlePopupImportFileDrop(event) {
  event.preventDefault();
  event.stopPropagation();
  $("#popupBackupFileDropZone").classList.remove("is-dragging");
  const file = event.dataTransfer?.files?.[0];
  if (!file) return;
  await previewPopupImportFile(file);
}

function clearPendingPopupImport() {
  pendingRestore = null;
  pendingTextFileImport = null;
}

function setPopupImportPreviewEmpty() {
  const preview = $("#popupRestorePreview");
  preview.classList.add("is-hidden");
  preview.classList.remove("is-error");
  preview.innerHTML = "";
}

function setPopupImportPreviewMessage(message, isError = false) {
  const preview = $("#popupRestorePreview");
  preview.classList.remove("is-hidden");
  preview.classList.toggle("is-error", isError);
  preview.innerHTML = `<span>${escapeHtml(message)}</span>`;
}

function isSupportedPopupImportFile(file) {
  return isJsonImportFile(file) || isTextOtpImportFile(file);
}

function isJsonImportFile(file) {
  const name = String(file?.name || "").toLowerCase();
  // Encrypted exports used to end in .json.enc.
  return name.endsWith(".json") || name.endsWith(".json.enc") || file?.type === "application/json";
}

function isTextOtpImportFile(file) {
  const name = String(file?.name || "").toLowerCase();
  return name.endsWith(".txt") || file?.type === "text/plain";
}

function countAccounts(groupId) {
  return state.accounts.filter((account) => account.groupId === groupId).length;
}

function downloadJson(payload, filename) {
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  // Not every browser has started reading the file by now.
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

function resetManualForm() {
  const form = $("#manualForm");
  form.reset();
  form.dataset.removeIcon = "false";
  form.dataset.hasCustomIcon = "false";
  delete form.dataset.customIconData;
  delete form.dataset.customIconColor;
  delete form.dataset.customIconColorMode;
  form.elements.id.value = "";
  form.elements.groupId.value = "";
  form.elements.usageCount.value = "0";
  $(".manual-advanced", form).open = false;
  $("#manualError").textContent = "";
  setSecretVisibility(false);
  updateManualGroupButtonText("");
  const iconButton = $("#manualIconButton");
  iconButton.classList.remove("has-custom-icon");
  iconButton.style.removeProperty("--manual-icon-bg");
  updateManualIconPreview();
  autoResizeManualNote();
  syncCustomSelects();
}

function autoResizeManualNote() {
  const note = $("#manualForm").elements.note;
  note.style.height = "auto";
  note.style.height = `${Math.max(42, note.scrollHeight + 2)}px`;
}

function updateManualIconFromIssuer() {
  const form = $("#manualForm");
  if (form.dataset.hasCustomIcon === "true") return;
  setManualIconColor(randomGeneratedIconColor());
  updateManualIconPreview();
}

async function updateManualIconFromFile(event) {
  const file = event.target.files?.[0];
  if (!file) return;
  const form = $("#manualForm");
  const customIcon = await createCustomIconFromFile(file);
  form.dataset.hasCustomIcon = "true";
  form.dataset.customIconData = customIcon.data;
  form.dataset.customIconColor = customIcon.color;
  form.dataset.customIconColorMode = customIcon.colorMode || "";
  setManualIconColor(customIcon.colorMode === THEME_CONTRAST_ICON_COLOR ? "var(--theme-contrast-icon-ring)" : customIcon.color);
  const image = $("#manualIconImage");
  $("#manualIconButton").classList.add("has-custom-icon");
  image.src = customIcon.data;
  image.classList.remove("is-hidden");
  $("#manualIconInitial").textContent = "";
}

function updateManualIconPreview(account) {
  const form = $("#manualForm");
  const image = $("#manualIconImage");
  const initial = $("#manualIconInitial");
  const iconButton = $("#manualIconButton");
  const customIcon = account?.icon?.type === "custom" && account.icon.data ? account.icon.data : "";
  const customColor = account?.icon?.type === "custom" && account.icon.color ? account.icon.color : "";
  const customColorMode = account?.icon?.type === "custom" && account.icon.colorMode ? account.icon.colorMode : "";
  const generatedColor = account?.icon?.type === "generated" && account.icon.color ? account.icon.color : "";
  if (customIcon) {
    form.dataset.hasCustomIcon = "true";
    if (customColor || customColorMode === THEME_CONTRAST_ICON_COLOR) {
      setManualIconColor(customColorMode === THEME_CONTRAST_ICON_COLOR ? "var(--theme-contrast-icon-ring)" : customColor);
    }
    iconButton.classList.add("has-custom-icon");
    image.src = customIcon;
    image.classList.remove("is-hidden");
    initial.textContent = "";
    return;
  }
  form.dataset.hasCustomIcon = form.elements.iconFile.files?.length ? "true" : "false";
  if (form.dataset.hasCustomIcon === "true") return;
  iconButton.classList.remove("has-custom-icon");
  image.removeAttribute("src");
  image.classList.add("is-hidden");
  initial.textContent = firstAlphabet(form.elements.issuer.value);
  if (generatedColor) setManualIconColor(generatedColor);
  if (!$("#manualIconButton").style.getPropertyValue("--manual-icon-bg")) {
    setManualIconColor(randomGeneratedIconColor());
  }
}

function setManualIconColor(color) {
  $("#manualIconButton").style.setProperty("--manual-icon-bg", color);
}

function getManualIconColor() {
  return $("#manualIconButton").style.getPropertyValue("--manual-icon-bg").trim();
}

function firstAlphabet(value) {
  return String(value || "").match(/[a-z]/i)?.[0]?.toUpperCase() || "";
}

function toggleSecretVisibility() {
  const input = $("#manualForm").elements.secret;
  setSecretVisibility(input.type === "password");
}

function setSecretVisibility(visible) {
  const input = $("#manualForm").elements.secret;
  const button = $("#toggleSecretVisibility");
  input.type = visible ? "text" : "password";
  button.classList.toggle("is-visible", visible);
  button.setAttribute("aria-label", visible ? "Hide secret" : "Show secret");
  button.title = visible ? "Hide secret" : "Show secret";
}

function openManualGroupModal() {
  pendingManualGroupId = $("#manualForm").elements.groupId.value || "";
  $("#manualGroupCreateInput").value = "";
  renderManualGroupOptions();
  $("#manualGroupModal").classList.remove("is-hidden");
  setTimeout(() => $("#manualGroupCreateInput").focus(), 0);
}

function closeManualGroupModal() {
  $("#manualGroupModal").classList.add("is-hidden");
}

function closeManualGroupModalOnBackdrop(event) {
  if (event.target.id === "manualGroupModal") closeManualGroupModal();
}

function renderManualGroupOptions() {
  const container = $("#manualGroupOptions");
  container.innerHTML = state.groups.length
    ? state.groups.map((group) => `
      <button class="manual-group-option ${pendingManualGroupId === group.id ? "is-selected" : ""}" type="button" data-group-id="${escapeAttr(group.id)}">
        <span>${escapeHtml(group.name)}</span>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m8 12 2.5 2.5L16 9"></path></svg>
      </button>
    `).join("")
    : `<div class="manual-group-empty">No groups yet</div>`;
}

function selectManualGroupOption(event) {
  const button = event.target.closest("[data-group-id]");
  if (!button) return;
  pendingManualGroupId = button.dataset.groupId;
  renderManualGroupOptions();
}

async function createManualGroupFromModal() {
  const input = $("#manualGroupCreateInput");
  const name = input.value.trim();
  if (!name) return toast("Enter a group name", true);
  if (state.groups.some((group) => group.name.toLowerCase() === name.toLowerCase())) {
    return toast("Group already exists", true);
  }
  const group = createGroup({ name }, state.groups.length);
  state.groups.push(group);
  state = await saveState(state);
  pendingManualGroupId = group.id;
  input.value = "";
  populateGroups();
  renderPopupSettingsLists();
  renderManualGroupOptions();
  toast("Group created");
}

function clearManualGroupSelection() {
  pendingManualGroupId = "";
  renderManualGroupOptions();
}

function saveManualGroupSelection() {
  $("#manualForm").elements.groupId.value = pendingManualGroupId || "";
  updateManualGroupButtonText(pendingManualGroupId);
  closeManualGroupModal();
}

function updateManualGroupButtonText(groupId) {
  const group = state.groups.find((item) => item.id === groupId);
  $("#manualGroupText").textContent = group?.name || "No group";
  $("#manualGroupButton").classList.toggle("has-value", Boolean(group));
}

function enhanceCustomSelects() {
  $$("select").forEach((select) => {
    if (select.dataset.customSelectReady === "true") return;
    select.dataset.customSelectReady = "true";
    select.classList.add("native-select-hidden");
    select.tabIndex = -1;
    const control = document.createElement("div");
    control.className = "custom-select";
    control.dataset.selectId = select.id || select.name || "";
    control.innerHTML = `
      <button type="button" class="custom-select-button" aria-haspopup="listbox" aria-expanded="false">
        <span></span>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 10l5 5 5-5"></path></svg>
      </button>
      <div class="custom-select-menu" role="listbox"></div>
    `;
    select.after(control);

    const button = $(".custom-select-button", control);
    button.addEventListener("click", () => toggleCustomSelect(control));
    button.addEventListener("keydown", (event) => handleCustomSelectKeydown(event, select, control));
    $(".custom-select-menu", control).addEventListener("click", (event) => {
      const option = event.target.closest("[data-value]");
      if (!option) return;
      selectCustomValue(select, control, option.dataset.value);
    });
    // Only the dropdown button opens the menu. Without this, a click on the name in a
    // surrounding label would make the browser open the hidden <select>.
    select.closest("label")?.addEventListener("click", (event) => event.preventDefault());
    syncCustomSelect(select);
  });

  document.addEventListener("click", (event) => {
    if (!event.target.closest(".custom-select")) closeCustomSelects();
  });
}

function syncCustomSelects() {
  $$("select[data-custom-select-ready='true']").forEach(syncCustomSelect);
}

function syncCustomSelect(select) {
  const control = select.nextElementSibling?.classList?.contains("custom-select") ? select.nextElementSibling : null;
  if (!control) return;
  const selected = select.selectedOptions[0] || select.options[0];
  $(".custom-select-button span", control).textContent = selected?.textContent || "";
  const menu = $(".custom-select-menu", control);
  menu.innerHTML = [...select.options].map((option) => `
    <button type="button" role="option" data-value="${escapeAttr(option.value)}" aria-selected="${option.value === select.value}">
      ${escapeHtml(option.textContent)}
    </button>
  `).join("");
}

function toggleCustomSelect(control) {
  const isOpen = control.classList.contains("is-open");
  closeCustomSelects();
  if (isOpen) return;
  control.classList.add("is-open");
  $(".custom-select-button", control).setAttribute("aria-expanded", "true");

  // Near the bottom of a screen, open upward so no option is cut off.
  control.classList.remove("opens-up");
  if (currentView === "dashboard") return;
  const area = $("#appView").getBoundingClientRect();
  const menu = $(".custom-select-menu", control).getBoundingClientRect();
  const button = $(".custom-select-button", control).getBoundingClientRect();
  control.classList.toggle("opens-up", menu.bottom > area.bottom && button.top - menu.height > area.top);
}

function closeCustomSelects() {
  $$(".custom-select.is-open").forEach((control) => {
    control.classList.remove("is-open");
    $(".custom-select-button", control).setAttribute("aria-expanded", "false");
  });
}

function selectCustomValue(select, control, value) {
  if (select.value !== value) {
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  }
  syncCustomSelect(select);
  closeCustomSelects();
}

function handleCustomSelectKeydown(event, select, control) {
  if (event.key === "Escape") {
    closeCustomSelects();
    return;
  }
  if (!["ArrowDown", "ArrowUp", "Enter", " "].includes(event.key)) return;
  event.preventDefault();
  if (event.key === "Enter" || event.key === " ") {
    toggleCustomSelect(control);
    return;
  }
  const options = [...select.options];
  const index = Math.max(0, options.findIndex((option) => option.value === select.value));
  const nextIndex = event.key === "ArrowDown"
    ? Math.min(options.length - 1, index + 1)
    : Math.max(0, index - 1);
  selectCustomValue(select, control, options[nextIndex].value);
}

async function unlockFromPin(event) {
  event.preventDefault();
  const button = $(".unlock-button");
  const pin = $("#pinInput").value.trim();
  if (button.disabled) return;
  if (!pin) {
    toast("Enter PIN first to unlock", true);
    $("#pinInput").focus();
    return;
  }
  button.disabled = true;
  try {
    const result = await unlockWithPin(pin);
    $("#pinInput").value = "";
    setPinVisibility(false);
    await finishUnlock(result);
  } catch (error) {
    toast(error.message, true);
    $("#pinInput").focus();
  } finally {
    button.disabled = false;
  }
}

function togglePinVisibility() {
  setPinVisibility($("#pinInput").type === "password");
  $("#pinInput").focus();
}

function setPinVisibility(visible) {
  const input = $("#pinInput");
  const button = $("#togglePinVisibility");
  input.type = visible ? "text" : "password";
  button.classList.toggle("is-visible", visible);
  button.title = visible ? "Hide PIN" : "Show PIN";
  button.setAttribute("aria-label", visible ? "Hide PIN" : "Show PIN");
}

async function unlockFromBiometric() {
  try {
    await unlockWithPasskey();
    await finishUnlock();
  } catch (error) {
    toast(biometricErrorMessage(error), true);
  }
}

function biometricErrorMessage(error) {
  const message = String(error?.message || "");
  if (/timed out|not allowed|webauthn|privacy-considerations/i.test(message)) {
    return "Passkey error or operation timed out.";
  }
  return message || "Passkey error or operation timed out.";
}

async function lockNow() {
  if (!lock.enabled) {
    updateLockButtonState();
    toast("Set a PIN before locking.", true);
    return;
  }
  await lockVault();
  showLockScreen();
}

function shouldShowAccountName(account, duplicates) {
  const value = account.name;
  if (!value) return { mode: "hidden", value: "" };
  const mode = state.settings.accountNameDisplayMode;
  if (mode === ACCOUNT_NAME_DISPLAY_MODES.HIDDEN) return { mode: "hidden", value: "" };
  if (mode === ACCOUNT_NAME_DISPLAY_MODES.NEXT_TO_ISSUER) return { mode: "next", value };
  if (mode === ACCOUNT_NAME_DISPLAY_MODES.NECESSARY) {
    return duplicates.get(String(account.issuer || "").toLowerCase()) > 1
      ? { mode: "below", value }
      : { mode: "hidden", value: "" };
  }
  return { mode: "below", value };
}

function accountIconColor(account) {
  if (account.icon?.type === "custom" && account.icon.colorMode === THEME_CONTRAST_ICON_COLOR) return "var(--theme-contrast-icon-ring)";
  if (account.icon?.type === "custom" && account.icon.color) return account.icon.color;
  if (account.icon?.type === "generated" && account.icon.color) return account.icon.color;
  return generatedFallbackIconColor(account);
}

function accountIconText(account) {
  return firstAlphabet(account.issuer) || "?";
}

function generatedFallbackIconColor(account) {
  const source = String(account.id || account.issuer || account.name || "photon");
  let hash = 0;
  for (let index = 0; index < source.length; index += 1) {
    hash = ((hash << 5) - hash) + source.charCodeAt(index);
    hash |= 0;
  }
  return GENERATED_ICON_COLORS[Math.abs(hash) % GENERATED_ICON_COLORS.length];
}

function generatedIconColorSet(accounts = []) {
  return new Set(accounts
    .filter((account) => account.icon?.type === "generated" && account.icon.color)
    .map((account) => account.icon.color.toLowerCase()));
}

function formatIssuerName(issuer) {
  const text = String(issuer || "Unknown issuer").trim() || "Unknown issuer";
  const chars = [...text];
  return chars.length > 18 ? `${chars.slice(0, 18).join("")}...` : text;
}

function formatCode(code) {
  if (!code || code === "Error") return code || "------";
  return String(code).replace(/(.{3})(?=.)/g, "$1 ");
}

function toast(message, isError = false) {
  const element = $("#toast");
  element.textContent = formatToastMessage(message);
  element.classList.toggle("is-error", isError);
  element.classList.add("is-visible");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => element.classList.remove("is-visible"), 2600);
}

function formatToastMessage(message) {
  const text = String(message ?? "").trimEnd();
  return text.endsWith(".") && !text.endsWith("...") ? text.slice(0, -1) : text;
}

function truncate(value, max) {
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[char]);
}

function escapeAttr(value) {
  return escapeHtml(value).replace(/`/g, "&#96;");
}

// Text can be selected and copied only inside input boxes.
function isTextField(target) {
  const element = target instanceof Element ? target : target?.parentElement;
  return Boolean(element?.closest("input, textarea"));
}

for (const type of ["selectstart", "copy", "cut"]) {
  document.addEventListener(type, (event) => {
    if (!isTextField(event.target)) event.preventDefault();
  });
}

// Text shown as dots (PIN, secret key, passwords) cannot be selected.
function clearHiddenTextSelection() {
  const input = document.activeElement;
  if (!(input instanceof HTMLInputElement) || input.type !== "password") return;
  if (input.selectionStart === input.selectionEnd) return;
  const cursor = input.selectionDirection === "backward" ? input.selectionStart : input.selectionEnd;
  input.setSelectionRange(cursor, cursor);
}

document.addEventListener("selectionchange", clearHiddenTextSelection);
document.addEventListener("select", clearHiddenTextSelection, true);

// Disable all interactions (dragging, context menu) with images in the extension
window.addEventListener("contextmenu", (event) => {
  if (event.target.tagName === "IMG") {
    event.preventDefault();
  }
}, true);

window.addEventListener("dragstart", (event) => {
  if (event.target.tagName === "IMG") {
    event.preventDefault();
  }
}, true);

function handlePopupCloseLock() {
  if (!locked && lock.enabled && lock.duration === LOCK_DURATIONS.IMMEDIATELY) lockVault().catch(() => {});
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") {
    handlePopupCloseLock();
  }
});

window.addEventListener("pagehide", handlePopupCloseLock);
