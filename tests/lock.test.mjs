import assert from "node:assert/strict";
import { test } from "node:test";
import { DRIVE_SYNC_KEY, INBOX_KEY, LOCK_ACTIVITY_KEY, LOCK_KEY, SESSION_LOCK_KEY, STORAGE_KEY } from "../src/shared/constants.js";
import { hashPin } from "../src/shared/crypto.js";
import {
  addToInbox, getLock, getLockInfo, getLockRemainingMs, holdKey, isLocked, lockIfExpired, lockVault, noteActivity,
  removeLock, removePasskey, setLockDuration, setPin, setUpPasskey, unlockWithPasskey, unlockWithPin, VaultLockedError
} from "../src/shared/lock.js";
import { getState, importWaitingScans, loadSealed, saveSealed, saveState, updateState } from "../src/shared/storage.js";
import { sealLocalVault } from "../src/shared/vault-crypto.js";

const PIN = "864209";
const SECRET = "JBSWY3DPEHPK3PXP";
const ACCOUNT = { id: "a", issuer: "GitHub", name: "alice@example.com", secret: SECRET };

let local;
let session;

// A new, empty browser profile.
function newProfile() {
  local = {};
  session = {};
  const area = (values) => ({
    get: async (key) => (key in values ? { [key]: structuredClone(values[key]) } : {}),
    set: async (next) => { Object.assign(values, structuredClone(next)); },
    remove: async (keys) => { for (const key of [].concat(keys)) delete values[key]; }
  });
  globalThis.chrome = { storage: { local: area(local), session: area(session) } };
}

async function newLockedProfile() {
  newProfile();
  await saveState({ accounts: [ACCOUNT] });
  await saveSealed(DRIVE_SYNC_KEY, { enabled: true, token: { value: "google-token" } });
  await setPin(PIN);
  await lockVault();
}

function assertNothingReadable() {
  const everything = JSON.stringify([local, session]);
  for (const value of [SECRET, "GitHub", "alice@example.com", "google-token", PIN]) {
    assert.ok(!everything.includes(value), `${value} can be read`);
  }
}

test("without a lock, everything stored is still encrypted", async () => {
  newProfile();
  await saveState({ accounts: [ACCOUNT] });
  await saveSealed(DRIVE_SYNC_KEY, { token: { value: "google-token" } });
  assertNothingReadable();
  assert.equal(await isLocked(), false);
  assert.equal((await getState()).accounts[0].secret, SECRET);
});

test("a vault that was stored as plain text gets encrypted", async () => {
  newProfile();
  local[STORAGE_KEY] = { accounts: [ACCOUNT] };
  assert.equal((await getState()).accounts[0].secret, SECRET);
  assertNothingReadable();
});

test("while locked, there is no way to read, change or replace the accounts", async () => {
  await newLockedProfile();
  assert.equal(await isLocked(), true);
  assertNothingReadable();
  const before = JSON.stringify(local);
  await assert.rejects(getState(), VaultLockedError);
  await assert.rejects(updateState((state) => state), VaultLockedError);
  await assert.rejects(saveState({ accounts: [] }), VaultLockedError);
  await assert.rejects(loadSealed(DRIVE_SYNC_KEY), VaultLockedError);
  await assert.rejects(setPin("111111"), VaultLockedError);
  await assert.rejects(removeLock(), VaultLockedError);
  await assert.rejects(setLockDuration("browser-restart"), VaultLockedError);
  assert.equal(JSON.stringify(local), before);
});

test("no key that can open the vault is stored while locked", async () => {
  await newLockedProfile();
  await unlockWithPin(PIN);
  const { key } = session[SESSION_LOCK_KEY];
  assert.ok(key.length > 40);
  await lockVault();
  assert.ok(!JSON.stringify([local, session]).includes(key));
});

test("calling the lock off, or making up a session, does not open the vault", async () => {
  await newLockedProfile();
  const lock = local[LOCK_KEY];
  local[LOCK_KEY] = { ...lock, mode: "off" };
  await assert.rejects(getState(), /cannot be opened/);
  delete local[LOCK_KEY];
  assert.equal(await isLocked(), true);
  await assert.rejects(getState(), VaultLockedError);
  assert.equal((await getLock()).mode, "broken");
  local[LOCK_KEY] = lock;
  session[SESSION_LOCK_KEY] = { keyId: lock.keyId, key: btoa("x".repeat(32)) };
  session[LOCK_ACTIVITY_KEY] = Date.now();
  await assert.rejects(getState());
});

test("one sealed value cannot be swapped for another", async () => {
  await newLockedProfile();
  await unlockWithPin(PIN);
  local[DRIVE_SYNC_KEY] = local[STORAGE_KEY];
  assert.equal(await loadSealed(DRIVE_SYNC_KEY), null);
});

test("the right PIN opens the vault, and wrong ones are slowed down", async () => {
  await newLockedProfile();
  for (let attempt = 1; attempt <= 5; attempt += 1) await assert.rejects(unlockWithPin("000000"), /did not match/);
  await assert.rejects(unlockWithPin("000000"), /Too many wrong PINs. Try again in 30 seconds/);
  await assert.rejects(unlockWithPin(PIN), /Too many wrong PINs/);
  assert.equal(await isLocked(), true);

  local[LOCK_KEY].retryAt = Date.now() - 1;
  await assert.rejects(unlockWithPin("000000"), /did not match/);
  await assert.rejects(unlockWithPin(PIN), /Try again in 60 seconds/);

  local[LOCK_KEY].retryAt = Date.now() - 1;
  await unlockWithPin(PIN);
  assert.equal(local[LOCK_KEY].failures, 0);
  assert.equal((await getState()).accounts[0].secret, SECRET);
  assert.equal((await loadSealed(DRIVE_SYNC_KEY)).token.value, "google-token");
});

test("a clock that was set back does not make the wait longer", async () => {
  await newLockedProfile();
  Object.assign(local[LOCK_KEY], { failures: 5, retryAt: Date.now() + 1e9 });
  await assert.rejects(unlockWithPin(PIN), /Try again in 30 seconds/);
});

test("a new PIN has 6 to 12 digits and replaces the old one", async () => {
  await newLockedProfile();
  await unlockWithPin(PIN);
  for (const bad of ["1234", "12345", "1234567890123", "abcdef", ""]) await assert.rejects(setPin(bad), /6 to 12 digits/);
  await setPin("975310");
  await lockVault();
  await assert.rejects(unlockWithPin(PIN), /did not match/);
  await unlockWithPin("975310");
  assert.equal((await getState()).accounts[0].secret, SECRET);
});

test("the key is taken away when the time is over, or when the clock is set back", async () => {
  await newLockedProfile();
  await unlockWithPin(PIN);
  assert.ok((await getLockRemainingMs()) > 55000);
  session[LOCK_ACTIVITY_KEY] = Date.now() - 61000;
  await noteActivity();
  await assert.rejects(getState(), VaultLockedError);
  assert.equal(await lockIfExpired(), true);
  assert.ok(!(SESSION_LOCK_KEY in session));
  await noteActivity();
  assert.equal(await isLocked(), true);

  await unlockWithPin(PIN);
  session[LOCK_ACTIVITY_KEY] = Date.now() + 3600000;
  assert.equal(await lockIfExpired(), true);
  await assert.rejects(getState(), VaultLockedError);
});

test("removing the lock keeps the accounts, encrypted with the device key", async () => {
  await newLockedProfile();
  await unlockWithPin(PIN);
  await removeLock();
  assert.equal(await isLocked(), false);
  assertNothingReadable();
  assert.equal((await getState()).accounts[0].secret, SECRET);
  assert.equal((await loadSealed(DRIVE_SYNC_KEY)).token.value, "google-token");
});

test("a sync that has begun may finish after locking, and nothing else may", async () => {
  await newLockedProfile();
  await unlockWithPin(PIN);
  await holdKey(async () => {
    await lockVault();
    assert.equal(await isLocked(), true);
    await updateState((state) => ({ ...state, groups: [{ name: "Work" }] }));
  });
  await assert.rejects(getState(), VaultLockedError);
  await unlockWithPin(PIN);
  assert.equal((await getState()).groups[0].name, "Work");
});

test("a scan that arrives while locked can be stored, but not read until unlocking", async () => {
  await newLockedProfile();
  await addToInbox("otpauth://totp/Late:bob?secret=KRSXG5CTMVRXEZLU&issuer=Late");
  assert.ok(!JSON.stringify([local, session]).includes("KRSXG5CTMVRXEZLU"));
  await assert.rejects(importWaitingScans(), VaultLockedError);
  await unlockWithPin(PIN);
  assert.equal(await importWaitingScans(), 1);
  assert.deepEqual(local[INBOX_KEY], []);
  assert.deepEqual((await getState()).accounts.map((account) => account.issuer), ["GitHub", "Late"]);
});

test("a lock from an older version becomes real encryption with the next PIN entry", async () => {
  newProfile();
  const { hash, salt } = await hashPin("1234");
  local[STORAGE_KEY] = await sealLocalVault({
    accounts: [ACCOUNT],
    settings: { theme: { mode: "amoled" }, lock: { enabled: true, pinHash: hash, pinSalt: salt, duration: "after-5-minutes", lastUnlockedAt: Date.now() } }
  });
  const info = await getLockInfo();
  assert.deepEqual([info.enabled, info.needsUpgrade, info.hasPin, info.hasPasskey, info.duration], [true, true, true, false, "after-5-minutes"]);
  assert.equal(info.look.theme.mode, "amoled");
  assert.equal(await isLocked(), true);
  await assert.rejects(getState(), VaultLockedError);
  assert.ok(!JSON.stringify(local).includes(hash));

  await assert.rejects(unlockWithPin("4321"), /did not match/);
  await unlockWithPin("1234");
  assert.equal((await getLockInfo()).needsUpgrade, false);
  assert.equal(local[STORAGE_KEY].version, 2);
  assert.equal((await getState()).accounts[0].secret, SECRET);
  await lockVault();
  await assert.rejects(getState(), VaultLockedError);
});

test("a passkey opens the vault with its own secret, and is refused if it has none", async () => {
  let secrets = true;
  const answer = async (options) => {
    const salt = options.publicKey.extensions.prf.eval.first;
    const first = await crypto.subtle.digest("SHA-256", new Uint8Array([...new TextEncoder().encode("inside the chip"), ...salt]));
    return {
      rawId: new Uint8Array([1, 2, 3]).buffer,
      getClientExtensionResults: () => (secrets ? { prf: { enabled: true, results: { first } } } : {})
    };
  };
  globalThis.PublicKeyCredential ||= class {};
  if (!globalThis.navigator) globalThis.navigator = {};
  Object.defineProperty(navigator, "credentials", { configurable: true, value: { create: answer, get: answer } });

  newProfile();
  await saveState({ accounts: [ACCOUNT] });
  await assert.rejects(setUpPasskey(), /Set a PIN first/);
  await setPin(PIN);
  secrets = false;
  await assert.rejects(setUpPasskey(), /cannot encrypt your accounts/);
  assert.equal((await getLockInfo()).hasPasskey, false);

  secrets = true;
  await setUpPasskey();
  await lockVault();
  assertNothingReadable();
  secrets = false;
  await assert.rejects(unlockWithPasskey(), /could not open/);
  secrets = true;
  await unlockWithPasskey();
  assert.equal((await getState()).accounts[0].secret, SECRET);
  await removePasskey();
  await lockVault();
  await assert.rejects(unlockWithPasskey(), /No passkey/);
  await unlockWithPin(PIN);
});
