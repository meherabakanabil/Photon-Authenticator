import test from "node:test";
import assert from "node:assert/strict";
import { importQrTextIntoState } from "../src/shared/qr-import.js";
import { normalizeState } from "../src/shared/storage.js";

const FIRST_URL = "otpauth://totp/Example:alice?secret=JBSWY3DPEHPK3PXP&issuer=Example";
const SECOND_URL = "otpauth://hotp/Work:bob?secret=JBSWY3DPEHPK3PXP&issuer=Work&counter=3";

test("imports one OTP QR payload into state", () => {
  const state = normalizeState({ accounts: [] });
  const result = importQrTextIntoState(state, FIRST_URL);

  assert.equal(result.importedCount, 1);
  assert.equal(result.duplicateCount, 0);
  assert.equal(state.accounts.length, 1);
  assert.equal(state.accounts[0].issuer, "Example");
  assert.equal(state.accounts[0].name, "alice");
  assert.equal(state.accounts[0].icon.type, "generated");
  assert.match(state.accounts[0].icon.color, /^#[0-9a-f]{6}$/i);
});

test("skips duplicate OTP QR payloads", () => {
  const state = normalizeState({ accounts: [] });
  importQrTextIntoState(state, FIRST_URL);
  const result = importQrTextIntoState(state, FIRST_URL);

  assert.equal(result.importedCount, 0);
  assert.equal(result.duplicateCount, 1);
  assert.equal(state.accounts.length, 1);
});

test("imports multiple OTP QR payload lines", () => {
  const state = normalizeState({ accounts: [] });
  const result = importQrTextIntoState(state, `${FIRST_URL}\n${SECOND_URL}`);

  assert.equal(result.importedCount, 2);
  assert.equal(result.duplicateCount, 0);
  assert.equal(state.accounts.length, 2);
  assert.equal(state.accounts[1].type, "HOTP");
  assert.equal(state.accounts[1].counter, 3);
  assert.equal(state.accounts[1].icon.type, "generated");
  assert.match(state.accounts[1].icon.color, /^#[0-9a-f]{6}$/i);
  assert.notEqual(state.accounts[1].icon.color, state.accounts[0].icon.color);
});

test("appends imported QR accounts after existing custom order", () => {
  const state = normalizeState({
    accounts: [{
      issuer: "Existing",
      name: "first",
      secret: "JBSWY3DPEHPK3PXP",
      customOrder: "8"
    }]
  });
  const result = importQrTextIntoState(state, FIRST_URL);

  assert.equal(result.importedCount, 1);
  assert.equal(state.accounts[0].customOrder, 8);
  assert.ok(state.accounts[1].customOrder > state.accounts[0].customOrder);
});
