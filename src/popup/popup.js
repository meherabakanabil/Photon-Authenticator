import { ACCOUNT_NAME_DISPLAY_MODES, CLOUD_PROVIDERS, SESSION_CLOUD_PASSWORD_KEY, SORT_MODES } from "../shared/constants.js";
import { getState, saveState, updateState } from "../shared/storage.js";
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
import { clearSessionUnlocked, createBiometricCredential, isLocked, setPinLock, unlockWithBiometric, unlockWithPin } from "../shared/lock.js";
import { backupFilename, createEncryptedBackup, createPlainBackup, parseBackupFile, previewRestoreBackup, restoreBackup } from "../shared/backup.js";
import { connectCloudProvider } from "../shared/cloud.js";

let state = await ensureAccountIconMetadata(await getState());
let locked = await isLocked(state.settings);
let activeContext = { tab: null, matches: [] };
let visibleAccounts = [];
let reorderController;
let pendingImports = [];
let pendingRestore = null;
let stopScanner;
let revealCodes = new Set();
let renderToken = 0;
let settingsSaveTimer;
let backupPasswordTimer;
let currentView = "dashboard";
let currentSettingsPanel = "menu";
let currentImportMode = "menu";
let pendingManualGroupId = "";
let pendingPopupRenameGroupId = "";
let openCardMenuId = "";
let menuButtonActive = false;
let timerRefreshPending = false;
let suppressCardCopyUntil = 0;
let moveModeActive = false;
let transferAccountId = "";
let transferUri = "";

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

applyTheme(state.settings);
setInitialControls();
enhanceCustomSelects();
bindEvents();
await refreshActiveContext();
render();
setInterval(() => refreshAccountTimersInPlace(), 1000);

function bindEvents() {
  $("#backButton").addEventListener("click", handleTopBack);
  $("#importButton").addEventListener("click", () => showView("import"));
  $("#openOptions").addEventListener("click", () => showView("settings"));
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
  $("#qrImageInput").addEventListener("change", importQrImages);
  $("#qrImageDropZone").addEventListener("dragenter", handleQrImageDrag);
  $("#qrImageDropZone").addEventListener("dragover", handleQrImageDrag);
  $("#qrImageDropZone").addEventListener("dragleave", handleQrImageDragLeave);
  $("#qrImageDropZone").addEventListener("drop", handleQrImageDrop);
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
  $("#matchStrip").addEventListener("click", requestSmartAutofillPermission);
  $$(".settings-menu-row").forEach((button) => button.addEventListener("click", () => {
    if (button.dataset.externalUrl) {
      openExternalUrl(button.dataset.externalUrl);
      return;
    }
    showSettingsPanel(button.dataset.settingsPanel);
  }));
  $("#settingsPanelBack").addEventListener("click", () => showSettingsPanel("menu"));
  $("#settingsView").addEventListener("change", handleSettingsAutoSave);
  $("#settingsView").addEventListener("input", handleSettingsAutoInput);
  $("#savePinButton").addEventListener("click", savePinSettings);
  $("#setupPopupBiometric").addEventListener("click", setupPopupBiometric);
  $("#clearPopupLock").addEventListener("click", clearPopupLock);
  $("#popupGroupForm").addEventListener("submit", createPopupGroup);
  $("#popupGroupsList").addEventListener("click", handlePopupGroupClick);
  $("#popupRenameGroupForm").addEventListener("submit", savePopupGroupRename);
  $("#cancelPopupRenameGroup").addEventListener("click", closePopupGroupRenameModal);
  $("#popupRenameGroupModal").addEventListener("click", closePopupGroupRenameModalOnBackdrop);
  $("#popupPlainBackup").addEventListener("click", downloadPopupPlainBackup);
  $("#popupEncryptedBackup").addEventListener("click", downloadPopupEncryptedBackup);
  $("#popupBackupFile").addEventListener("change", previewPopupBackupFile);
  $("#popupRestorePreview").addEventListener("click", restorePopupBackupClick);
  $("#popupCloudProviders").addEventListener("click", handlePopupCloudClick);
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

function render() {
  applyTheme(state.settings);
  $(".shell").classList.toggle("is-locked", locked);
  $("#lockedView").classList.toggle("is-hidden", !locked);
  $("#appView").classList.toggle("is-hidden", locked);
  updateBiometricUnlockState();
  updateLockButtonState();
  $("#backButton").disabled = locked;
  $("#importButton").disabled = locked;
  $("#openOptions").disabled = locked;
  $("#manualHeaderSave").disabled = locked;
  if (!locked) {
    populateGroups();
    populatePopupSettings();
    renderPopupSettingsLists();
    renderMatchStrip();
    renderAccounts();
    updateMoveModeButtonState();
  }
}

async function ensureAccountIconMetadata(currentState) {
  let changed = false;
  const accounts = await Promise.all(currentState.accounts.map(async (account) => {
    const hasCustomIcon = account.icon?.type === "custom" && account.icon.data;
    const hasGeneratedIcon = account.icon?.type === "generated" && account.icon.color;
    if (hasCustomIcon) {
      if (isUsableIconRingColor(account.icon.color) || account.icon.colorMode === THEME_CONTRAST_ICON_COLOR) return account;
      try {
        const color = await dominantColorFromDataUrl(account.icon.data);
        changed = true;
        return {
          ...account,
          icon: {
            ...account.icon,
            color: isThemeContrastIconColor(color) ? "" : color,
            colorMode: isThemeContrastIconColor(color) ? THEME_CONTRAST_ICON_COLOR : ""
          }
        };
      } catch {
        return account;
      }
    }
    if (hasGeneratedIcon) return account;
    changed = true;
    return {
      ...account,
      icon: createGeneratedIcon()
    };
  }));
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
  const previews = await Promise.all(visibleAccounts.map(async (account) => {
    try {
      return { account, preview: await generateOtpPreview(account) };
    } catch (error) {
      return { account, error };
    }
  }));
  if (currentToken !== renderToken) return;

  $("#accountsList").innerHTML = previews.map(({ account, preview, error }, index) => (
    renderAccountCard(account, preview, error, duplicates, index, sortMode)
  )).join("");
  syncAccountMenus();

  if (!soft) installReorderController();
}

function updateDashboardEmptyState() {
  const hasAccounts = state.accounts.length > 0;
  const hasVisibleAccounts = visibleAccounts.length > 0;
  const isFilteredEmpty = hasAccounts && !hasVisibleAccounts;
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
  try {
    await Promise.all(cards.map(async (card) => {
      const account = state.accounts.find((item) => item.id === card.dataset.id);
      if (!account) return;

      try {
        const preview = await generateOtpPreview(account);
        const codeHidden = state.settings.hideCodesByDefault && !revealCodes.has(account.id);
        const isExpiring = preview.timeRemaining <= 5 && account.type !== "HOTP";
        const ring = $(".account-icon-ring", card);
        const code = $(".otp-code", card);
        const nextCode = $(".next-otp-code", card);

        if (ring) {
          ring.style.setProperty("--ring-progress", account.type === "HOTP" ? "0" : String(preview.progress || 0));
          ring.setAttribute("aria-label", account.type === "HOTP" ? "Counter based code" : `${preview.timeRemaining || 0} seconds remaining`);
        }

        card.classList.toggle("is-expiring", isExpiring);
        if (code) {
          code.classList.toggle("is-expiring-code", isExpiring && !codeHidden);
          if (!codeHidden) code.textContent = formatCode(preview.current);
        }
        if (nextCode && state.settings.showNextCode && preview.next && !codeHidden) {
          nextCode.textContent = formatCode(preview.next);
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

function renderAccountCard(account, preview, error, duplicates, index, sortMode) {
  const codeHidden = state.settings.hideCodesByDefault && !revealCodes.has(account.id);
  const displayName = shouldShowAccountName(account, duplicates);
  const isExpiring = preview?.timeRemaining <= 5 && account.type !== "HOTP";
  const ringTiming = getRingTiming(account);
  const icon = account.icon?.type === "custom" && account.icon.data ? account.icon.data : "";
  const currentCode = error ? "Error" : preview.current;
  const menuOpen = openCardMenuId === account.id;
  const accountName = displayName.value ? `(${displayName.value})` : "";
  const ringColor = accountIconColor(account);
  const iconStyle = `--account-ring-color:${ringColor};--account-icon-bg:${icon ? "transparent" : ringColor};--ring-progress:${ringTiming.progress};--period-seconds:${ringTiming.period};--elapsed-seconds:${ringTiming.elapsed}`;
  const timerLabel = account.type === "HOTP"
    ? "Counter based code"
    : `${preview?.timeRemaining || 0} seconds remaining`;
  const shownCode = codeHidden ? "••••••" : formatCode(currentCode);

  return `
    <article class="otp-card ${isExpiring ? "is-expiring" : ""} ${menuOpen ? "has-open-menu" : ""} ${moveModeActive ? "is-move-mode" : ""}" tabindex="0" data-id="${escapeHtml(account.id)}" aria-label="${escapeHtml(account.issuer || account.name)} OTP account">
      <div class="card-main">
        <div class="account-icon-ring ${account.type === "HOTP" ? "is-static" : ""}" style="${escapeAttr(iconStyle)}" aria-label="${escapeAttr(timerLabel)}">
          <div class="account-icon ${icon ? "has-custom-icon" : ""}">${icon ? `<img src="${escapeAttr(icon)}" alt="">` : escapeHtml(accountIconText(account))}</div>
        </div>
        <div class="account-title">
          <div class="issuer-line">
            <h2 class="issuer">${escapeHtml(account.issuer || "Unknown issuer")}</h2>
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

function getRingTiming(account) {
  if (account.type === "HOTP") return { period: 1, elapsed: 0, progress: 0 };
  const period = Math.max(1, Number(account.period) || 30);
  const elapsed = (Date.now() / 1000) % period;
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
  if (button) return runAccountAction(button.dataset.action, button.dataset.id);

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
  form.elements.url.value = account.url || "";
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
}

async function deleteAccount(account) {
  await updateState((next) => {
    next.accounts = next.accounts.filter((item) => item.id !== account.id);
    return next;
  });
  state = await getState();
  toast("Account deleted.");
  render();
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
      await chrome.scripting.insertCSS({ target: { tabId: tab.id }, files: ["src/content/qr-area-scan.css"] });
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: (theme) => {
          window.__photonQrScanTheme = theme;
        },
        args: [createQrScanTheme()]
      });
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["src/vendor/jsQR.js", "src/content/qr-area-scan.js"] });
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
    for (const index of checkedIndexes) {
      const candidate = pendingImports[index];
      const key = `${candidate.issuer.toLowerCase()}|${candidate.name.toLowerCase()}|${candidate.secret.toUpperCase()}`;
      if (!existing.has(key)) {
        next.accounts.push(createAccount({
          ...candidate,
          customOrder: nextAccountCustomOrder(next.accounts),
          icon: candidate.icon?.type === "custom" ? candidate.icon : createGeneratedIcon()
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

function renderMatchStrip() {
  const strip = $("#matchStrip");
  if (!activeContext.tab?.url || !activeContext.matches.length) {
    strip.classList.add("is-hidden");
    return;
  }
  strip.classList.remove("is-hidden");
  strip.innerHTML = `
    <span>${activeContext.matches.length} matching account${activeContext.matches.length === 1 ? "" : "s"} for this site.</span>
    <button class="mini-button" data-enable-site-autofill>Enable smart on this site</button>
  `;
}

async function requestSmartAutofillPermission(event) {
  if (!event.target.closest("[data-enable-site-autofill]")) return;
  try {
    if (!activeContext.tab?.url) throw new Error("No active website is available.");
    const pattern = `${new URL(activeContext.tab.url).origin}/*`;
    const granted = await chrome.permissions.request({ origins: [pattern] });
    if (!granted) throw new Error("Site permission was not granted.");
    state.settings.autofill.smart = true;
    state.settings.autofill.contentScriptEnabled = true;
    state = await saveState(state);
    const response = await chrome.runtime.sendMessage({ type: "REQUEST_HOST_PERMISSION", origin: activeContext.tab.url });
    if (!response?.ok || !response.granted) throw new Error(response?.error || "Smart autofill could not start on this site.");
    toast("Smart autofill enabled for this site.");
  } catch (error) {
    toast(error.message, true);
  }
}

async function refreshActiveContext() {
  try {
    const response = await chrome.runtime.sendMessage({ type: "GET_ACTIVE_TAB_CONTEXT" });
    if (response?.ok) activeContext = { tab: response.tab, matches: response.matches || [] };
    $("#tabContext").textContent = "AUTHENTICATOR";
  } catch {
    $("#tabContext").textContent = "AUTHENTICATOR";
  }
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
    toast("Could not open source code", true);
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
}

function handleTopBack() {
  if (currentView === "settings" && currentSettingsPanel !== "menu") {
    showSettingsPanel("menu");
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
  const isQrImageImport = currentView === "import" && currentImportMode === "image";
  const isOtpUrlImport = currentView === "import" && currentImportMode === "urls";
  const hasHeaderAction = isManualEntry || isOtpUrlImport;
  const isContextTitle = isSettingsDetail || isImportDetail || isTransferView;
  const title = isSettingsDetail ? settingsPanelTitle(currentSettingsPanel) : isImportDetail ? importModeTitle(currentImportMode) : isTransferView ? "Transfer entries" : "Photon";
  const backTitle = isSettingsDetail ? "Back to settings" : isImportDetail ? "Back to import options" : isTransferView ? "Back to codes" : "Back to codes";
  $("#openOptions").classList.toggle("is-hidden", isManualEntry || isQrImageImport || isOtpUrlImport || isTransferView);
  $("#moveModeButton").classList.toggle("is-hidden", currentView !== "dashboard" || isManualEntry || isQrImageImport || isOtpUrlImport || isTransferView);
  $("#lockButton").classList.toggle("is-hidden", isManualEntry || isQrImageImport || isOtpUrlImport || isTransferView);
  $("#manualHeaderSave").classList.toggle("is-hidden", !hasHeaderAction);
  $("#manualHeaderSave").textContent = isOtpUrlImport ? "Import" : "Save";
  $("#manualHeaderSave").title = isOtpUrlImport ? "Import OTP URLs" : "Save account";
  $("#manualHeaderSave").setAttribute("aria-label", isOtpUrlImport ? "Import OTP URLs" : "Save account");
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

function importModeTitle(mode) {
  return {
    scan: "Scan QR Code",
    manual: "Manual Entry",
    image: "Import QR Images",
    urls: "Import OTP URLs"
  }[mode] || "Import New";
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
  const mode = state.settings.theme?.mode || "dark";
  const accent = state.settings.theme?.accentColors?.[mode] || "#66e3a1";
  return { mode, accent };
}

function settingsPanelTitle(panelName) {
  return {
    appearance: "Appearance",
    security: "Account security",
    groups: "Vault options",
    backup: "Cloud backup",
    "import-export": "Import & Export",
    autofill: "Autofill",
    about: "About"
  }[panelName] || "Settings";
}

function populatePopupSettings() {
  $("#settingsThemeMode").value = state.settings.theme.mode;
  $("#settingsPopupWidthMode").value = state.settings.popupWidth.mode;
  $("#settingsNameDisplay").value = state.settings.accountNameDisplayMode;
  $("#settingsHideCodes").checked = Boolean(state.settings.hideCodesByDefault);
  $("#settingsShowNextCode").checked = Boolean(state.settings.showNextCode);
  $("#settingsLockEnabled").checked = Boolean(state.settings.lock.pinHash);
  $("#settingsBiometricEnabled").checked = Boolean(state.settings.lock.biometricEnabled);
  $("#settingsLockDuration").value = state.settings.lock.duration;
  $("#popupBackupFrequency").value = state.settings.backup.frequency;
  $("#settingsSmartAutofill").checked = Boolean(state.settings.autofill.smart);
  $("#settingsContentScript").checked = state.settings.autofill.contentScriptEnabled !== false;
  syncCustomSelects();
}

function handleSettingsAutoInput(event) {
  const target = event.target;
  if (!(target instanceof HTMLInputElement)) return;
  if (target.id === "popupBackupPassword") {
    queueSessionPasswordSave();
    return;
  }
  if (target.type === "color") {
    queueSettingsAutoSave();
  }
}

function handleSettingsAutoSave(event) {
  const target = event.target;
  if (!(target instanceof HTMLInputElement || target instanceof HTMLSelectElement)) return;
  if (target.id === "popupBackupFile") return;
  if (target.id === "popupBackupPassword") {
    queueSessionPasswordSave();
    return;
  }
  if (target.id === "settingsPin" || target.id === "settingsPinConfirm") return;
  if (target.id === "settingsBiometricEnabled" && target.checked && !state.settings.lock.biometricCredentialId) {
    queueSettingsAutoSave(120);
    return;
  }
  queueSettingsAutoSave(120);
}

function queueSettingsAutoSave(delay = 250) {
  clearTimeout(settingsSaveTimer);
  updateSettingsSaveStatus("Saving...");
  settingsSaveTimer = setTimeout(() => savePopupSettings({ silent: true }), delay);
}

function queueSessionPasswordSave() {
  clearTimeout(backupPasswordTimer);
  backupPasswordTimer = setTimeout(() => {
    rememberPopupBackupPassword().catch((error) => toast(error.message, true));
  }, 250);
}

async function savePinSettings() {
  clearTimeout(settingsSaveTimer);
  updateSettingsSaveStatus("Saving...");
  await savePopupSettings();
}

function updateLockButtonState() {
  $("#lockButton").disabled = locked || !state.settings.lock.enabled || !hasUnlockMethod(state.settings);
}

function updateBiometricUnlockState() {
  const canUseBiometric = Boolean(state.settings.lock.biometricEnabled && state.settings.lock.biometricCredentialId);
  const useBiometricOnly = canUseBiometric && !state.settings.lock.pinHash;
  const button = $("#biometricUnlock");
  $("#unlockForm").classList.toggle("is-biometric-only", useBiometricOnly);
  button.classList.toggle("is-hidden", !canUseBiometric);
  button.disabled = !canUseBiometric;
  button.title = useBiometricOnly ? "Unlock with biomatric" : "Use biometric unlock";
  button.setAttribute("aria-label", button.title);
}

function hasUnlockMethod(settings) {
  return Boolean(
    settings.lock.pinHash ||
    (settings.lock.biometricEnabled && settings.lock.biometricCredentialId)
  );
}

async function savePopupSettings({ silent = false } = {}) {
  try {
    const pin = $("#settingsPin").value.trim();
    const pinConfirm = $("#settingsPinConfirm").value.trim();
    const wantsPinLock = $("#settingsLockEnabled").checked;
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
    state.settings.enableClickHoldReorder = true;
    state.settings.lock.duration = $("#settingsLockDuration").value;
    state.settings.lock.biometricEnabled = $("#settingsBiometricEnabled").checked;
    state.settings.backup.frequency = $("#popupBackupFrequency").value;
    state.settings.autofill.smart = $("#settingsSmartAutofill").checked;
    state.settings.autofill.contentScriptEnabled = $("#settingsContentScript").checked;

    if (state.settings.lock.biometricEnabled && !state.settings.lock.biometricCredentialId) {
      $("#settingsBiometricEnabled").checked = false;
      state.settings.lock.biometricEnabled = false;
      throw new Error("Set up biomatric before enabling lock.");
    }
    if (!state.settings.lock.biometricEnabled) {
      state.settings.lock.biometricCredentialId = "";
    }
    if (pin || pinConfirm) {
      if (!pin) throw new Error("Enter PIN first.");
      if (!pinConfirm) throw new Error("Enter PIN again to confirm.");
      if (pin !== pinConfirm) throw new Error("PIN entries do not match.");
    }
    if (!wantsPinLock && !pin) {
      state.settings.lock.pinHash = "";
      state.settings.lock.pinSalt = "";
      state.settings.lock.lastUnlockedAt = 0;
      await clearSessionUnlocked();
    }
    if (pin) {
      state.settings = await setPinLock(state.settings, pin);
      $("#settingsPin").value = "";
      $("#settingsPinConfirm").value = "";
      $("#settingsLockEnabled").checked = true;
    }
    state.settings.lock.enabled = hasUnlockMethod(state.settings);
    if (wantsPinLock && !state.settings.lock.pinHash) {
      $("#settingsLockEnabled").checked = false;
      throw new Error("Set a PIN before enabling lock.");
    }
    await rememberPopupBackupPassword();
    state = await saveState(state);
    applyTheme(state.settings);
    updateLockButtonState();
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

async function setupPopupBiometric() {
  try {
    const credentialId = await createBiometricCredential();
    state.settings.lock.biometricCredentialId = credentialId;
    state.settings.lock.biometricEnabled = true;
    state.settings.lock.enabled = true;
    $("#settingsBiometricEnabled").checked = true;
    $("#settingsLockEnabled").checked = Boolean(state.settings.lock.pinHash);
    state = await saveState(state);
    updateLockButtonState();
    toast("Biometric unlock is ready.");
  } catch (error) {
    toast(biometricErrorMessage(error), true);
  }
}

async function clearPopupLock() {
  if (!confirm("Clear PIN and biometric lock settings?")) return;
  state.settings.lock = {
    enabled: false,
    pinHash: "",
    pinSalt: "",
    biometricEnabled: false,
    biometricCredentialId: "",
    duration: "after-1-minute",
    lastUnlockedAt: 0
  };
  await clearSessionUnlocked();
  state = await saveState(state);
  populatePopupSettings();
  toast("Lock cleared.");
}

async function createPopupGroup(event) {
  event.preventDefault();
  const name = new FormData(event.currentTarget).get("groupName").trim();
  if (!name) return toast("Enter a group name.", true);
  if (state.groups.some((group) => group.name.toLowerCase() === name.toLowerCase())) return toast("Group already exists.", true);
  state.groups.push(createGroup({ name }, state.groups.length));
  state = await saveState(state);
  event.currentTarget.reset();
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
  renderPopupCloudProviders();
}

function renderPopupGroups() {
  $("#popupGroupsList").innerHTML = state.groups.length
    ? state.groups.map((group) => `
      <div class="settings-row">
        <div class="settings-row-main">
          <div><strong>${escapeHtml(group.name)}</strong><span>${countAccounts(group.id)} accounts</span></div>
          <div class="settings-row-actions">
            <button class="mini-button" data-group-action="rename" data-group-id="${escapeAttr(group.id)}">Rename</button>
            <button class="mini-button" data-group-action="delete" data-group-id="${escapeAttr(group.id)}">Delete</button>
          </div>
        </div>
      </div>
    `).join("")
    : `<div class="settings-row"><span>No groups yet.</span></div>`;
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
    await rememberPopupBackupPassword();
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
  if (!file) return;
  try {
    const payload = await parseBackupFile(await file.text(), $("#popupBackupPassword").value);
    const preview = previewRestoreBackup(state, payload);
    pendingRestore = payload;
    $("#popupRestorePreview").innerHTML = `
      <strong>Ready to restore</strong>
      <span>${preview.accountCount} accounts, ${preview.groupCount} groups, ${preview.duplicateCount} duplicates detected.</span>
      <button id="popupRestoreNow" class="primary-button">Restore previewed import</button>
    `;
  } catch (error) {
    pendingRestore = null;
    $("#popupRestorePreview").textContent = error.message;
  }
}

async function restorePopupBackupClick(event) {
  if (event.target.id !== "popupRestoreNow" || !pendingRestore) return;
  if (!confirm("Restore this import now?")) return;
  state = restoreBackup(state, pendingRestore, $("#popupRestoreMode").value);
  state = await saveState(state);
  pendingRestore = null;
  $("#popupRestorePreview").textContent = "Import restored.";
  populateGroups();
  renderPopupSettingsLists();
  await renderAccounts();
  toast("Import restored.");
}

async function handlePopupCloudClick(event) {
  const button = event.target.closest("button[data-provider-action]");
  if (!button) return;
  const providerId = button.dataset.providerId;
  const action = button.dataset.providerAction;
  if (action === "connect") return connectPopupProvider(providerId);
  if (action === "backup") return backupPopupProviderNow(providerId);
  if (action === "disconnect") return disconnectPopupProvider(providerId);
}

async function connectPopupProvider(providerId) {
  try {
    const granted = await chrome.permissions.request({ permissions: ["identity"] });
    if (!granted) throw new Error("Identity permission was not granted.");
    state.cloudProviders[providerId] = await connectCloudProvider(providerId);
    state = await saveState(state);
    renderPopupCloudProviders();
    toast("Provider connected.");
  } catch (error) {
    toast(error.message, true);
  }
}

async function backupPopupProviderNow(providerId) {
  try {
    await rememberPopupBackupPassword();
    const encryptedBackup = await createEncryptedBackup(state, $("#popupBackupPassword").value);
    const response = await chrome.runtime.sendMessage({ type: "CLOUD_BACKUP_NOW", providerId, encryptedBackup });
    if (!response?.ok) throw new Error(response?.error || "Cloud backup failed.");
    state = await getState();
    renderPopupCloudProviders();
    toast("Cloud backup complete.");
  } catch (error) {
    toast(error.message, true);
  }
}

async function disconnectPopupProvider(providerId) {
  if (!confirm("Disconnect this cloud provider?")) return;
  const response = await chrome.runtime.sendMessage({ type: "DISCONNECT_CLOUD", providerId });
  if (!response?.ok) return toast(response?.error || "Could not disconnect provider.", true);
  state = await getState();
  renderPopupCloudProviders();
  toast("Provider disconnected.");
}

function renderPopupCloudProviders() {
  $("#popupCloudProviders").innerHTML = Object.values(CLOUD_PROVIDERS).map((provider) => {
    const providerState = state.cloudProviders[provider.id];
    const connected = Boolean(providerState?.connected);
    return `
      <div class="settings-row">
        <div class="settings-row-main">
          <div>
            <strong>${escapeHtml(provider.name)}</strong>
            <span>${connected ? "Connected" : "Disconnected"} - last backup ${providerState?.lastBackupAt ? new Date(providerState.lastBackupAt).toLocaleDateString() : "never"}</span>
          </div>
        </div>
        <div class="settings-row-actions">
          <button class="mini-button" data-provider-action="connect" data-provider-id="${escapeAttr(provider.id)}">Connect</button>
          <button class="mini-button" data-provider-action="backup" data-provider-id="${escapeAttr(provider.id)}" ${connected ? "" : "disabled"}>Backup now</button>
          <button class="mini-button" data-provider-action="disconnect" data-provider-id="${escapeAttr(provider.id)}" ${connected ? "" : "disabled"}>Disconnect</button>
        </div>
      </div>
    `;
  }).join("");
}

async function rememberPopupBackupPassword() {
  const password = $("#popupBackupPassword").value;
  if (password && chrome.storage?.session) {
    await chrome.storage.session.set({ [SESSION_CLOUD_PASSWORD_KEY]: password });
  }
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
  URL.revokeObjectURL(url);
}

function resetManualForm() {
  const form = $("#manualForm");
  form.reset();
  form.dataset.removeIcon = "false";
  form.dataset.hasCustomIcon = "false";
  delete form.dataset.customIconData;
  delete form.dataset.customIconColor;
  delete form.dataset.customIconColorMode;
  form.elements.groupId.value = "";
  form.elements.url.value = "";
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
  note.style.height = `${Math.max(46, note.scrollHeight)}px`;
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
  $("#manualGroupText").textContent = group?.name || "Group";
  $("#manualGroupButton").classList.toggle("has-value", Boolean(group));
}

function enhanceCustomSelects() {
  $$("select").forEach((select) => {
    if (select.dataset.customSelectReady === "true") return;
    select.dataset.customSelectReady = "true";
    select.classList.add("native-select-hidden");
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
  const pin = $("#pinInput").value.trim();
  if (!pin) {
    toast("Enter PIN first to unlock", true);
    return;
  }
  try {
    await unlockWithPin(state.settings, pin);
    $("#pinInput").value = "";
    setPinVisibility(false);
    locked = false;
    toast("Vault unlocked.");
    render();
  } catch (error) {
    toast(error.message, true);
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
    await unlockWithBiometric(state.settings.lock.biometricCredentialId);
    locked = false;
    toast("Vault unlocked.");
    render();
  } catch (error) {
    toast(biometricErrorMessage(error), true);
  }
}

function biometricErrorMessage(error) {
  const message = String(error?.message || "");
  if (/timed out|not allowed|webauthn|privacy-considerations/i.test(message)) {
    return "Biomatric error or operation timed out.";
  }
  return message || "Biomatric error or operation timed out.";
}

async function lockNow() {
  if (!state.settings.lock.enabled || !hasUnlockMethod(state.settings)) {
    updateLockButtonState();
    toast("Set a PIN or biomatric before locking.", true);
    return;
  }
  await clearSessionUnlocked();
  state.settings.lock.lastUnlockedAt = 0;
  state = await saveState(state);
  locked = true;
  render();
  toast("Vault locked.");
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

function formatCode(code) {
  if (!code || code === "Error") return code || "------";
  return String(code).replace(/(.{3})(?=.)/g, "$1 ");
}

function toast(message, isError = false) {
  const element = $("#toast");
  element.textContent = formatToastMessage(message);
  element.style.background = isError ? "var(--danger)" : "var(--text)";
  element.style.color = isError ? "#210000" : "var(--bg)";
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
