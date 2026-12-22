import test from "node:test";
import assert from "node:assert/strict";
import { base32ToBytes, bytesToBase64 } from "../src/shared/encoding.js";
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

test("parses Google Authenticator migration URLs", () => {
  const parsed = parseOtpEntriesFromText(createMigrationUrl([{
    secret: "JBSWY3DPEHPK3PXP",
    name: "alice@example.com",
    issuer: "Google",
    algorithm: 1,
    digits: 1,
    type: 2
  }, {
    secret: "JBSWY3DPEHPK3PXQ",
    name: "server",
    issuer: "Ops",
    algorithm: 2,
    digits: 2,
    type: 1,
    counter: 9
  }]));

  assert.equal(parsed.entries.length, 2);
  assert.equal(parsed.entries[0].issuer, "Google");
  assert.equal(parsed.entries[0].name, "alice@example.com");
  assert.equal(parsed.entries[0].secret, "JBSWY3DPEHPK3PXP");
  assert.equal(parsed.entries[0].type, "TOTP");
  assert.equal(parsed.entries[1].type, "HOTP");
  assert.equal(parsed.entries[1].hashFunction, "SHA256");
  assert.equal(parsed.entries[1].digits, 8);
  assert.equal(parsed.entries[1].counter, 9);
});

function createMigrationUrl(accounts) {
  const payload = concatBytes(
    ...accounts.map((account) => fieldMessage(1, concatBytes(
      fieldBytes(1, base32ToBytes(account.secret)),
      fieldString(2, account.name),
      fieldString(3, account.issuer),
      fieldVarint(4, account.algorithm),
      fieldVarint(5, account.digits),
      fieldVarint(6, account.type),
      fieldVarint(7, account.counter || 0)
    ))),
    fieldVarint(2, 1),
    fieldVarint(3, accounts.length),
    fieldVarint(4, 0)
  );
  return `otpauth-migration://offline?data=${encodeURIComponent(bytesToBase64(payload))}`;
}

function fieldVarint(fieldNumber, value) {
  return concatBytes(varint((fieldNumber * 8) + 0), varint(value));
}

function fieldString(fieldNumber, value) {
  return fieldBytes(fieldNumber, new TextEncoder().encode(value));
}

function fieldMessage(fieldNumber, value) {
  return fieldBytes(fieldNumber, value);
}

function fieldBytes(fieldNumber, value) {
  return concatBytes(varint((fieldNumber * 8) + 2), varint(value.length), value);
}

function varint(value) {
  const bytes = [];
  let next = value;
  do {
    let byte = next & 0x7f;
    next = Math.floor(next / 128);
    if (next) byte |= 0x80;
    bytes.push(byte);
  } while (next);
  return Uint8Array.from(bytes);
}

function concatBytes(...chunks) {
  const length = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const output = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.length;
  }
  return output;
}
