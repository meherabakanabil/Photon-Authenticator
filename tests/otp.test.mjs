import test from "node:test";
import assert from "node:assert/strict";
import { generateOtp, generateOtpPreview, hotp, getTimeRemaining, motp, validateOtpSecret } from "../src/shared/otp.js";

const RFC_SECRET = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";

test("generates RFC 4226 HOTP codes", async () => {
  assert.equal(await hotp(RFC_SECRET, 0, 6, "SHA1"), "755224");
  assert.equal(await hotp(RFC_SECRET, 1, 6, "SHA1"), "287082");
});

test("generates RFC 6238 TOTP codes with global Unix-time alignment", async () => {
  const account = {
    secret: RFC_SECRET,
    type: "TOTP",
    hashFunction: "SHA1",
    period: 30,
    digits: 8
  };
  assert.equal(await generateOtp(account, { now: 59000 }), "94287082");
  assert.equal(getTimeRemaining(30, 59000), 1);
  assert.equal(getTimeRemaining(30, 60000), 30);
});

test("validates Base32 secrets with helpful errors", () => {
  assert.equal(validateOtpSecret("JBSWY3DPEHPK3PXP", "TOTP").valid, true);
  assert.equal(validateOtpSecret("not valid *", "TOTP").valid, false);
});

test("previews the next HOTP counter without changing current counter", async () => {
  const preview = await generateOtpPreview({ secret: RFC_SECRET, type: "HOTP", counter: 0, digits: 6, hashFunction: "SHA1" });
  assert.equal(preview.current, "755224");
  assert.equal(preview.next, "287082");
});

test("generates deterministic MOTP-style codes", () => {
  assert.equal(motp("secret", 1, 6, "1234").length, 6);
  assert.match(motp("secret", 1, 6, "1234"), /^[A-F0-9]{6}$/);
});
