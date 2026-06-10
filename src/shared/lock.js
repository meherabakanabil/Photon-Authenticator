import { LOCK_DURATIONS, SESSION_LOCK_KEY } from "./constants.js";
import { hashPin, verifyPin } from "./crypto.js";

export async function setPinLock(settings, pin) {
  if (!/^\d{4,12}$/.test(pin)) throw new Error("PIN must be 4 to 12 digits.");
  const hashed = await hashPin(pin);
  return {
    ...settings,
    lock: {
      ...settings.lock,
      enabled: true,
      pinSalt: hashed.salt,
      pinHash: hashed.hash,
      lastUnlockedAt: Date.now()
    }
  };
}

export async function unlockWithPin(settings, pin) {
  const ok = await verifyPin(pin, settings.lock.pinSalt, settings.lock.pinHash);
  if (!ok) throw new Error("PIN did not match.");
  await setSessionUnlocked(Date.now());
  return true;
}

export async function isLocked(settings) {
  if (!settings.lock?.enabled) return false;
  const session = await getSessionUnlocked();
  const last = Math.max(settings.lock.lastUnlockedAt || 0, session || 0);
  if (!last) return true;
  const duration = settings.lock.duration;
  if (duration === LOCK_DURATIONS.BROWSER_RESTART) return !session;
  if (duration === LOCK_DURATIONS.IMMEDIATELY) return true;
  return Date.now() - last > durationMs(duration);
}

export async function setSessionUnlocked(timestamp) {
  if (globalThis.chrome?.storage?.session) {
    await chrome.storage.session.set({ [SESSION_LOCK_KEY]: timestamp });
  } else {
    sessionStorage.setItem(SESSION_LOCK_KEY, String(timestamp));
  }
}

export async function clearSessionUnlocked() {
  if (globalThis.chrome?.storage?.session) {
    await chrome.storage.session.remove(SESSION_LOCK_KEY);
  } else {
    sessionStorage.removeItem(SESSION_LOCK_KEY);
  }
}

export async function getSessionUnlocked() {
  if (globalThis.chrome?.storage?.session) {
    const result = await chrome.storage.session.get(SESSION_LOCK_KEY);
    return result[SESSION_LOCK_KEY] || 0;
  }
  return Number(sessionStorage.getItem(SESSION_LOCK_KEY) || 0);
}

export async function createBiometricCredential() {
  if (!globalThis.PublicKeyCredential) throw new Error("Platform authenticator is not available.");
  const challenge = crypto.getRandomValues(new Uint8Array(32));
  const credential = await navigator.credentials.create({
    publicKey: {
      challenge,
      rp: { name: "Photon Authenticator" },
      user: {
        id: crypto.getRandomValues(new Uint8Array(16)),
        name: "photon-local-user",
        displayName: "Photon Authenticator"
      },
      pubKeyCredParams: [{ type: "public-key", alg: -7 }, { type: "public-key", alg: -257 }],
      authenticatorSelection: { authenticatorAttachment: "platform", userVerification: "required" },
      timeout: 60000,
      attestation: "none"
    }
  });
  return arrayBufferToBase64(credential.rawId);
}

export async function unlockWithBiometric(credentialIdBase64) {
  if (!globalThis.PublicKeyCredential) throw new Error("Platform authenticator is not available.");
  const challenge = crypto.getRandomValues(new Uint8Array(32));
  await navigator.credentials.get({
    publicKey: {
      challenge,
      allowCredentials: [{ type: "public-key", id: base64ToArrayBuffer(credentialIdBase64) }],
      userVerification: "required",
      timeout: 60000
    }
  });
  await setSessionUnlocked(Date.now());
  return true;
}

function durationMs(duration) {
  if (duration === LOCK_DURATIONS.AFTER_30_SECONDS) return 30000;
  if (duration === LOCK_DURATIONS.AFTER_5_MINUTES) return 300000;
  if (duration === LOCK_DURATIONS.AFTER_15_MINUTES) return 900000;
  return 60000;
}

function arrayBufferToBase64(buffer) {
  let binary = "";
  for (const byte of new Uint8Array(buffer)) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function base64ToArrayBuffer(value) {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}
