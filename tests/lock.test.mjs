import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_SETTINGS } from "../src/shared/constants.js";
import { verifyPin } from "../src/shared/crypto.js";
import { setPinLock } from "../src/shared/lock.js";
import { sealLocalVault } from "../src/shared/vault-crypto.js";

test("stores PIN lock as a hash and never as raw local state", async () => {
  const pin = "8642097531";
  const settings = await setPinLock(DEFAULT_SETTINGS, pin);
  const serializedSettings = JSON.stringify(settings);

  assert.equal(settings.lock.enabled, true);
  assert.equal(typeof settings.lock.pinHash, "string");
  assert.equal(typeof settings.lock.pinSalt, "string");
  assert.notEqual(settings.lock.pinHash, pin);
  assert.equal("pin" in settings.lock, false);
  assert.doesNotMatch(serializedSettings, new RegExp(pin));
  assert.equal(await verifyPin(pin, settings.lock.pinSalt, settings.lock.pinHash), true);
  assert.equal(await verifyPin("000000", settings.lock.pinSalt, settings.lock.pinHash), false);

  const localEnvelope = await sealLocalVault({ settings });
  assert.doesNotMatch(JSON.stringify(localEnvelope), new RegExp(pin));
});
