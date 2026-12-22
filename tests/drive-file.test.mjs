import test from "node:test";
import assert from "node:assert/strict";
import {
  createDriveKey, DrivePasswordMissingError, DrivePasswordNeededError, isDrivePassword, readDriveFile, unlockDriveFile, writeDriveFile
} from "../src/shared/drive-file.js";
import { createAccount } from "../src/shared/models.js";

const SECRET = "JBSWY3DPEHPK3PXP";
const vault = {
  accounts: [createAccount({
    id: "a", name: "me@example.com", issuer: "GitHub", secret: SECRET, createdAt: 1000, updatedAt: 2000,
    icon: { type: "generated", color: "#13a875" }
  })],
  groups: [],
  deleted: { old: 3000 }
};

test("a file is never written without a password, but an old one can still be read", async () => {
  await assert.rejects(writeDriveFile(vault), DrivePasswordMissingError);
  const old = JSON.stringify({ format: "photon-drive-backup", version: 1, encrypted: false, data: vault });
  const { data, key } = await readDriveFile(old);
  assert.equal(key, null);
  assert.deepEqual(data.accounts, vault.accounts);
  assert.deepEqual({ ...data.deleted }, vault.deleted);
});

test("a password hides everything about the accounts", async () => {
  const key = await createDriveKey("correct horse");
  const text = await writeDriveFile(vault, key);
  for (const value of [SECRET, "GitHub", "me@example.com"]) assert.ok(!text.includes(value));
  assert.deepEqual((await readDriveFile(text, [key])).data.accounts, vault.accounts);
});

test("another device needs the right password", async () => {
  const text = await writeDriveFile(vault, await createDriveKey("correct horse"));
  await assert.rejects(readDriveFile(text, []), DrivePasswordNeededError);
  await assert.rejects(unlockDriveFile(text, "wrong horse"), /does not open/);
  const key = await unlockDriveFile(text, "correct horse");
  assert.deepEqual((await readDriveFile(text, [key])).data.accounts, vault.accounts);
});

test("the old password is recognised, and nothing else is", async () => {
  const key = await createDriveKey("correct horse");
  assert.equal(await isDrivePassword("correct horse", key), true);
  for (const wrong of ["wrong horse", "", undefined]) assert.equal(await isDrivePassword(wrong, key), false);
});

test("short passwords, other files and damaged files are refused", async () => {
  await assert.rejects(createDriveKey("short"), /at least 8/);
  await assert.rejects(readDriveFile("not json"), /could not be read/);
  await assert.rejects(readDriveFile("{}"), /could not be read/);
  await assert.rejects(readDriveFile(JSON.stringify({ format: "photon-drive-backup", version: 2 })), /newer Photon/);
  const weak = { format: "photon-drive-backup", version: 1, encrypted: true, iterations: 1, salt: "AAAA" };
  await assert.rejects(unlockDriveFile(JSON.stringify(weak), "correct horse"), /could not be read/);
});
