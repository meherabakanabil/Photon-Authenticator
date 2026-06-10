(function installPhotonAutofill() {
  if (window.__photonAutofillInstalled) return;
  window.__photonAutofillInstalled = true;

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message?.type !== "PHOTON_FILL_OTP") return;
    const field = findOtpField();
    if (!field) {
      sendResponse({ filled: false, reason: "No OTP input field was found on this page." });
      return true;
    }
    fillField(field, message.code);
    sendResponse({ filled: true });
    return true;
  });

  setTimeout(setupSmartChip, 500);
  document.addEventListener("focusin", () => setupSmartChip(), true);

  function findOtpField() {
    const inputs = [...document.querySelectorAll("input, textarea")]
      .filter((field) => !field.disabled && !field.readOnly && isVisible(field));
    return inputs.find(isLikelyOtpField) || inputs.find((field) => field.maxLength >= 4 && field.maxLength <= 10) || null;
  }

  function isLikelyOtpField(field) {
    const haystack = [
      field.autocomplete,
      field.inputMode,
      field.name,
      field.id,
      field.placeholder,
      field.ariaLabel,
      field.getAttribute("data-testid"),
      field.getAttribute("data-test")
    ].join(" ").toLowerCase();
    return /one-time|otp|2fa|mfa|totp|auth|verification|security code|token|code/.test(haystack);
  }

  function fillField(field, code) {
    field.focus();
    field.value = code;
    field.dispatchEvent(new InputEvent("input", { bubbles: true, data: code, inputType: "insertText" }));
    field.dispatchEvent(new Event("change", { bubbles: true }));
    field.classList.remove("photon-autofill-flash");
    void field.offsetWidth;
    field.classList.add("photon-autofill-flash");
    setTimeout(() => field.classList.remove("photon-autofill-flash"), 320);
  }

  async function setupSmartChip() {
    const field = findOtpField();
    if (!field || document.querySelector(".photon-smart-chip")) return;
    const context = await chrome.runtime.sendMessage({ type: "PHOTON_SMART_CONTEXT" }).catch(() => null);
    if (!context?.ok || !context.enabled || !context.matches?.length) return;
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "photon-smart-chip";
    chip.textContent = context.matches.length === 1 ? `Photon: ${context.matches[0].issuer}` : `Photon (${context.matches.length})`;
    chip.addEventListener("click", async () => {
      chip.disabled = true;
      const response = await chrome.runtime.sendMessage({ type: "PHOTON_SMART_FILL", accountId: context.matches[0].id }).catch((error) => ({ ok: false, error: error.message }));
      if (response?.ok && response.code) fillField(field, response.code);
      chip.remove();
    });
    positionChip(chip, field);
    document.body.append(chip);
  }

  function positionChip(chip, field) {
    const rect = field.getBoundingClientRect();
    chip.style.top = `${Math.max(8, window.scrollY + rect.top - 36)}px`;
    chip.style.left = `${Math.max(8, window.scrollX + rect.left)}px`;
  }

  function isVisible(element) {
    const rect = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    return rect.width > 0 && rect.height > 0 && style.visibility !== "hidden" && style.display !== "none";
  }
})();
