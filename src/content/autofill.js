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

  function isVisible(element) {
    const rect = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    return rect.width > 0 && rect.height > 0 && style.visibility !== "hidden" && style.display !== "none";
  }
})();
