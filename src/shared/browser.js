// Photon runs on the same code in every browser. This is all that Firefox and Safari do differently.

const isFirefox = globalThis.location?.protocol === "moz-extension:";
const isSafari = globalThis.location?.protocol === "safari-web-extension:";

// Their popups close when a file chooser opens, so choosing a file needs a window of its own.
export const popupClosesForFiles = isFirefox || isSafari;

// They only let a website, and not an extension on its own, create a passkey.
export const passkeysWork = !isFirefox && !isSafari;

// The address that Google sends the user back to after signing in. Google does not accept
// Firefox's own address, but Firefox also listens on this local one.
export function signInRedirectUrl() {
  const url = chrome.identity.getRedirectURL();
  return isFirefox ? `http://127.0.0.1/mozoauth2/${new URL(url).hostname.split(".")[0]}` : url;
}

// Safari has no way for an extension to sign in to Google.
export function canSignInToGoogle() {
  return Boolean(globalThis.chrome?.identity?.launchWebAuthFlow);
}
