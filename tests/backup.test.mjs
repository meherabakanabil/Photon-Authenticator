import test from "node:test";
import assert from "node:assert/strict";
import { createEncryptedBackup, createPlainBackup, previewRestoreBackup, restoreBackup } from "../src/shared/backup.js";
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
