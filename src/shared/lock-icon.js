const SIZES = [16, 32, 48, 128];

let lastLocked = null;

// The toolbar icon shows whether Photon is locked.
export async function setActionLockIcon(locked, { force = false } = {}) {
  if (!globalThis.chrome?.action?.setIcon || (!force && lastLocked === locked)) return;
  lastLocked = locked;
  const name = locked ? "icon-locked" : "icon";
  const path = Object.fromEntries(SIZES.map((size) => [size, chrome.runtime.getURL(`assets/${name}-${size}.png`)]));
  await chrome.action.setIcon({ path }).catch(() => {});
}
