import test from "node:test";
import assert from "node:assert/strict";
import { createOtpAuthUrl, parseOtpAuthUrl, parseOtpEntriesFromText } from "../src/shared/otpauth.js";

test("parses otpauth URLs into account records", () => {
  const account = parseOtpAuthUrl("otpauth://totp/Example:alice%40example.com?secret=JBSWY3DPEHPK3PXP&issuer=Example&period=30&digits=6&algorithm=SHA1");
  assert.equal(account.issuer, "Example");
  assert.equal(account.name, "alice@example.com");
  assert.equal(account.secret, "JBSWY3DPEHPK3PXP");
  assert.equal(account.type, "TOTP");
  assert.equal(account.hashFunction, "SHA1");
});

test("extracts multiple otpauth URLs from pasted text", () => {
  const parsed = parseOtpEntriesFromText(`
    otpauth://totp/A:a?secret=JBSWY3DPEHPK3PXP&issuer=A
    otpauth://hotp/B:b?secret=JBSWY3DPEHPK3PXP&issuer=B&counter=4
  `);
  assert.equal(parsed.entries.length, 2);
  assert.equal(parsed.entries[1].type, "HOTP");
  assert.equal(parsed.entries[1].counter, 4);
});

test("serializes account records back to otpauth URLs", () => {
  const original = parseOtpAuthUrl("otpauth://totp/Example:alice?secret=JBSWY3DPEHPK3PXP&issuer=Example&period=45&digits=7");
  const roundTrip = parseOtpAuthUrl(createOtpAuthUrl(original));
  assert.equal(roundTrip.period, 45);
  assert.equal(roundTrip.digits, 7);
  assert.equal(roundTrip.issuer, "Example");
});
