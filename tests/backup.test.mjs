import test from "node:test";
import assert from "node:assert/strict";
import { createEncryptedBackup, createPlainBackup, parseBackupFile, previewRestoreBackup, restoreBackup } from "../src/shared/backup.js";
import { decryptJsonWithPassword } from "../src/shared/crypto.js";
import { normalizeState } from "../src/shared/storage.js";

function fixtureState() {
  return normalizeState({
    accounts: [{
      id: "acct_1",
      name: "alice",
      issuer: "Example",
      secret: "JBSWY3DPEHPK3PXP",
      type: "TOTP",
      hashFunction: "SHA1",
      period: 30,
      digits: 6
    }],
    groups: [{ id: "grp_1", name: "Work" }]
  });
}

test("creates plain backups with normalized state", () => {
  const backup = createPlainBackup(fixtureState());
  assert.equal(backup.format, "photon-backup");
  assert.equal(backup.data.accounts.length, 1);
});

test("previews and merges restore payloads with duplicate detection", () => {
  const current = fixtureState();
  const backup = createPlainBackup(fixtureState());
  const preview = previewRestoreBackup(current, backup);
  assert.equal(preview.duplicateCount, 1);
  const restored = restoreBackup(current, backup, "merge");
  assert.equal(restored.accounts.length, 1);
});

test("merge restore appends new accounts after existing custom order", () => {
  const current = normalizeState({
    accounts: [{
      issuer: "Current",
      name: "owner",
      secret: "JBSWY3DPEHPK3PXP",
      customOrder: 6
    }]
  });
  const backup = createPlainBackup(normalizeState({
    accounts: [{
      issuer: "Incoming",
      name: "backup",
      secret: "JBSWY3DPEHPK3PXQ",
      customOrder: 0
    }]
  }));
  const restored = restoreBackup(current, backup, "merge");

  assert.equal(restored.accounts.length, 2);
  assert.ok(restored.accounts[1].customOrder > restored.accounts[0].customOrder);
});

test("creates decryptable encrypted backups", async () => {
  const backup = await createEncryptedBackup(fixtureState(), "correct horse battery staple");
  assert.equal(backup.format, "photon-encrypted-backup");
  const decrypted = await decryptJsonWithPassword(backup, "correct horse battery staple");
  assert.equal(decrypted.data.accounts[0].issuer, "Example");
});

test("a wrong password and a damaged file are refused with a clear message", async () => {
  const backup = await createEncryptedBackup(fixtureState(), "correct horse battery staple");
  await assert.rejects(parseBackupFile(JSON.stringify(backup), "wrong horse"), /does not open this backup/);
  await assert.rejects(parseBackupFile(JSON.stringify({ ...backup, iterations: 1e12 }), "wrong horse"), /damaged/);
});

test("a backup file cannot carry or change the lock, or reach into JavaScript's own objects", () => {
  const lock = { enabled: false, pinHash: "stolen", pinSalt: "salt" };
  const state = normalizeState({ ...fixtureState(), settings: { lock } });
  assert.ok(!JSON.stringify(createPlainBackup(state)).includes("stolen"));
  const evil = JSON.parse(`{"accounts":[],"settings":{"lock":{"enabled":false},"__proto__":{"hacked":true}},"__proto__":{"hacked":true}}`);
  const restored = restoreBackup(fixtureState(), evil, "replace");
  assert.equal("lock" in restored.settings, false);
  assert.equal(restored.hacked, undefined);
  assert.equal(restored.settings.hacked, undefined);
  assert.equal({}.hacked, undefined);
});

test("account pictures can only be pictures, never links to a website", () => {
  const icon = (data) => normalizeState({ accounts: [{ secret: "JBSWY3DPEHPK3PXP", icon: { type: "custom", data } }] }).accounts[0].icon.data;
  assert.equal(icon("https://tracker.example/pixel.png"), "");
  assert.equal(icon("data:text/html;base64,PGI+"), "");
  assert.equal(icon("data:image/webp;base64,UklGRg=="), "data:image/webp;base64,UklGRg==");
});

test("detects accounts from a raw JSON account array import", async () => {
  const payload = await parseBackupFile(JSON.stringify([{
    issuer: "Array Import",
    name: "alice",
    secret: "JBSWY3DPEHPK3PXQ",
    type: "TOTP",
    period: 30,
    digits: 6,
    icon: { type: "custom", data: "data:image/png;base64,abc123" }
  }]));
  const preview = previewRestoreBackup(normalizeState({ accounts: [] }), payload);

  assert.equal(preview.accountCount, 1);
  assert.equal(preview.incoming.accounts[0].issuer, "Array Import");
  assert.equal(preview.incoming.accounts[0].icon.type, "none");
  assert.equal(preview.incoming.accounts[0].icon.data, "");
});

test("ignores custom icon image data from Photon JSON backups", async () => {
  const payload = await parseBackupFile(JSON.stringify({
    format: "photon-backup",
    data: {
      accounts: [{
        issuer: "Icon Import",
        name: "alice",
        secret: "JBSWY3DPEHPK3PXT",
        icon: { type: "custom", data: "data:image/png;base64,abc123" }
      }]
    }
  }));
  const preview = previewRestoreBackup(normalizeState({ accounts: [] }), payload);

  assert.equal(preview.accountCount, 1);
  assert.equal(preview.incoming.accounts[0].icon.type, "none");
  assert.equal(preview.incoming.accounts[0].icon.data, "");
});

test("detects accounts from Aegis-style JSON entries", async () => {
  const payload = await parseBackupFile(JSON.stringify({
    db: {
      entries: [{
        type: "totp",
        name: "me@example.com",
        issuer: "Aegis Import",
        info: {
          secret: "JBSWY3DPEHPK3PXR",
          algo: "SHA256",
          digits: 8,
          period: 45
        }
      }]
    }
  }));
  const preview = previewRestoreBackup(normalizeState({ accounts: [] }), payload);

  assert.equal(preview.accountCount, 1);
  assert.equal(preview.incoming.accounts[0].issuer, "Aegis Import");
  assert.equal(preview.incoming.accounts[0].hashFunction, "SHA256");
  assert.equal(preview.incoming.accounts[0].digits, 8);
  assert.equal(preview.incoming.accounts[0].period, 45);
});

test("detects multiple nested OTP URI strings from JSON imports", async () => {
  const raw = JSON.stringify({
    items: [
      { login: { totp: "otpauth://totp/Json:one?secret=JBSWY3DPEHPK3PXA&issuer=Json" } },
      { login: { totp: "otpauth://hotp/Json:two?secret=JBSWY3DPEHPK3PXB&issuer=Json&counter=7" } }
    ]
  }).replaceAll("/", "\\/");
  const payload = await parseBackupFile(raw);
  const preview = previewRestoreBackup(normalizeState({ accounts: [] }), payload);

  assert.equal(preview.accountCount, 2);
  assert.equal(preview.incoming.accounts[1].type, "HOTP");
  assert.equal(preview.incoming.accounts[1].counter, 7);
});
