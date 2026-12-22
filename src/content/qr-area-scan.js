(function startPhotonQrAreaScan() {
  const MIN_SELECTION_SIZE = 18;
  const CLOSE_DELAY_MS = 1400;

  if (window.__photonQrAreaScan?.cleanup) window.__photonQrAreaScan.cleanup();

  let startPoint = null;
  let activePointerId = null;
  let cleanedUp = false;
  let busy = false;

  const overlay = document.createElement("div");
  overlay.className = "photon-qr-scan-overlay";
  applyThemeToOverlay(overlay, window.__photonQrScanTheme);
  overlay.innerHTML = `
    <div class="photon-qr-scan-hint">
      <strong>Select QR code area</strong>
      <span>Click and hold to drag around the QR code</span>
    </div>
    <div class="photon-qr-scan-selection"></div>
    <div class="photon-qr-scan-status" role="status" aria-live="polite"></div>
  `;

  const selection = overlay.querySelector(".photon-qr-scan-selection");
  const status = overlay.querySelector(".photon-qr-scan-status");

  document.documentElement.append(overlay);
  window.__photonQrAreaScan = { cleanup };

  overlay.addEventListener("pointerdown", onPointerDown);
  overlay.addEventListener("pointermove", onPointerMove);
  overlay.addEventListener("pointerup", onPointerUp);
  overlay.addEventListener("pointercancel", cancelSelection);
  document.addEventListener("keydown", onKeyDown, true);

  function onPointerDown(event) {
    if (busy || event.button !== 0) return;
    activePointerId = event.pointerId;
    startPoint = { x: event.clientX, y: event.clientY };
    overlay.setPointerCapture?.(event.pointerId);
    overlay.classList.add("is-selecting");
    drawSelection(startPoint.x, startPoint.y, 0, 0);
    event.preventDefault();
  }

  function onPointerMove(event) {
    if (!startPoint || event.pointerId !== activePointerId) return;
    const rect = rectFromPoints(startPoint.x, startPoint.y, event.clientX, event.clientY);
    drawSelection(rect.left, rect.top, rect.width, rect.height);
    event.preventDefault();
  }

  async function onPointerUp(event) {
    if (!startPoint || event.pointerId !== activePointerId) return;
    const rect = rectFromPoints(startPoint.x, startPoint.y, event.clientX, event.clientY);
    cancelSelection();
    if (rect.width < MIN_SELECTION_SIZE || rect.height < MIN_SELECTION_SIZE) {
      showStatus("Selected area is too small", true);
      setTimeout(cleanup, CLOSE_DELAY_MS);
      return;
    }

    busy = true;
    showStatus("Scanning selected area...");
    try {
      const text = await decodeSelection(rect);
      if (!text) throw new Error("No QR code found in selected area");
      const response = await chrome.runtime.sendMessage({ type: "PHOTON_IMPORT_QR_TEXT", text });
      if (!response?.ok) throw new Error(response?.error || "Selected QR code could not be imported");
      const isDuplicateOnly = !response.waiting && !response.importedCount && response.duplicateCount > 0;
      showStatus(formatImportMessage(response), isDuplicateOnly);
      setTimeout(cleanup, CLOSE_DELAY_MS);
    } catch (error) {
      busy = false;
      showStatus(safeErrorMessage(error), true);
      setTimeout(cleanup, CLOSE_DELAY_MS);
    }
  }

  function cancelSelection() {
    startPoint = null;
    activePointerId = null;
    overlay.classList.remove("is-selecting");
    drawSelection(0, 0, 0, 0);
  }

  function onKeyDown(event) {
    if (event.key !== "Escape") return;
    event.preventDefault();
    cleanup();
  }

  async function decodeSelection(rect) {
    let response;
    overlay.style.visibility = "hidden";
    try {
      await nextFrame();
      response = await chrome.runtime.sendMessage({ type: "PHOTON_CAPTURE_VISIBLE_TAB" });
    } finally {
      overlay.style.visibility = "";
    }
    if (!response?.ok || !response.dataUrl) {
      throw new Error(response?.error || "Could not capture the current page");
    }

    const image = await loadImage(response.dataUrl);
    const scaleX = image.naturalWidth / window.innerWidth;
    const scaleY = image.naturalHeight / window.innerHeight;
    const source = {
      x: Math.max(0, Math.round(rect.left * scaleX)),
      y: Math.max(0, Math.round(rect.top * scaleY)),
      width: Math.max(1, Math.round(rect.width * scaleX)),
      height: Math.max(1, Math.round(rect.height * scaleY))
    };

    const canvas = document.createElement("canvas");
    canvas.width = source.width;
    canvas.height = source.height;
    const context = canvas.getContext("2d", { alpha: false });
    context.drawImage(image, source.x, source.y, source.width, source.height, 0, 0, source.width, source.height);

    return decodeQrCodesFromCanvas(canvas, context);
  }

  async function decodeQrCodesFromCanvas(canvas, context) {
    if ("BarcodeDetector" in globalThis) {
      try {
        const detector = new BarcodeDetector({ formats: ["qr_code"] });
        const codes = await detector.detect(canvas);
        const text = codes.map((code) => code.rawValue).filter(Boolean).join("\n");
        if (text) return text;
      } catch {
        // Fall through to bundled decoder.
      }
    }

    if (typeof globalThis.jsQR === "function") {
      const imageData = context.getImageData(0, 0, canvas.width, canvas.height);
      const code = globalThis.jsQR(imageData.data, canvas.width, canvas.height, { inversionAttempts: "attemptBoth" });
      return code?.data || "";
    }

    throw new Error("QR decoder is not available. Reload Photon and try again");
  }

  function loadImage(dataUrl) {
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error("Could not read the selected page image."));
      image.src = dataUrl;
    });
  }

  function nextFrame() {
    return new Promise((resolve) => requestAnimationFrame(() => resolve()));
  }

  function rectFromPoints(startX, startY, endX, endY) {
    const left = Math.max(0, Math.min(startX, endX));
    const top = Math.max(0, Math.min(startY, endY));
    const right = Math.min(window.innerWidth, Math.max(startX, endX));
    const bottom = Math.min(window.innerHeight, Math.max(startY, endY));
    return {
      left,
      top,
      width: Math.max(0, right - left),
      height: Math.max(0, bottom - top)
    };
  }

  function drawSelection(left, top, width, height) {
    selection.style.left = `${left}px`;
    selection.style.top = `${top}px`;
    selection.style.width = `${width}px`;
    selection.style.height = `${height}px`;
  }

  function showStatus(message, isError = false) {
    status.textContent = String(message || "");
    status.classList.toggle("is-error", Boolean(isError));
    status.classList.add("is-visible");
  }

  function formatImportMessage(response) {
    if (response.waiting) return "Unlock Photon to finish adding this account";
    if (response.importedCount > 0) {
      if (response.importedCount === 1 && !response.duplicateCount) return "Account added successfully";
      const accountText = response.importedCount === 1 ? "account" : "accounts";
      const duplicateText = response.duplicateCount ? ` ${response.duplicateCount} duplicate skipped` : "";
      return `Imported ${response.importedCount} ${accountText}${duplicateText}`.trim();
    }
    if (response.duplicateCount > 0) return "This account is already saved";
    return "No OTP account found in selected QR code";
  }

  function safeErrorMessage(error) {
    return trimTrailingPeriod(error?.message || "QR scan could not be completed");
  }

  function trimTrailingPeriod(message) {
    const text = String(message || "").trimEnd();
    return text.endsWith(".") && !text.endsWith("...") ? text.slice(0, -1) : text;
  }

  function applyThemeToOverlay(element, theme = {}) {
    const accent = normalizeHex(theme.accent) || "#66e3a1";
    const mode = theme.mode === "light" || theme.mode === "amoled" ? theme.mode : "dark";
    const accentRgb = hexToRgb(accent).join(" ");
    const isLight = mode === "light";

    element.dataset.theme = mode;
    element.style.setProperty("--photon-qr-accent", accent);
    element.style.setProperty("--photon-qr-accent-rgb", accentRgb);
    element.style.setProperty("--photon-qr-panel", isLight ? "246 248 247" : mode === "amoled" ? "0 0 0" : "17 19 18");
    element.style.setProperty("--photon-qr-panel-strong", isLight ? "255 255 255" : mode === "amoled" ? "5 7 6" : "24 27 26");
    element.style.setProperty("--photon-qr-text", isLight ? "18 32 25" : "247 255 249");
    element.style.setProperty("--photon-qr-muted", isLight ? "86 104 94" : "173 189 180");
    element.style.setProperty("--photon-qr-scrim", isLight ? "18 32 25" : "0 0 0");
  }

  function normalizeHex(value) {
    const raw = String(value || "").trim();
    if (/^#[0-9a-f]{6}$/i.test(raw)) return raw;
    if (/^#[0-9a-f]{3}$/i.test(raw)) {
      return `#${raw.slice(1).split("").map((char) => char + char).join("")}`;
    }
    return "";
  }

  function hexToRgb(hex) {
    const clean = normalizeHex(hex).slice(1);
    const value = Number.parseInt(clean, 16);
    return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
  }

  function cleanup() {
    if (cleanedUp) return;
    cleanedUp = true;
    document.removeEventListener("keydown", onKeyDown, true);
    overlay.remove();
    if (window.__photonQrAreaScan?.cleanup === cleanup) {
      delete window.__photonQrAreaScan;
    }
  }
})();
