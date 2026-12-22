import test from "node:test";
import assert from "node:assert/strict";
import { createPlainBackup, restoreBackup } from "../src/shared/backup.js";
import { normalizeState } from "../src/shared/storage.js";
import { deleteFromTrash, removeExpiredTrash, restoreFromTrash, trashAccounts, trashDaysLeft, TRASH_DAYS } from "../src/shared/trash.js";

const DAY = 24 * 60 * 60 * 1000;
const ids = (items) => items.map((item) => item.id).sort();
const account = (id, patch = {}) => ({ id, issuer: id, name: "me", secret: "JBSWY3DPEHPK3PXP", icon: { type: "generated", data: "", color: "#336699", colorMode: "" }, updatedAt: 5000, createdAt: 1000, ...patch });
const vault = (patch = {}) => normalizeState({
  accounts: [account("a", { groupId: "g1", note: "keep me" }), account("b"), account("c")],
  groups: [{ id: "g1", name: "Work" }],
  ...patch
});

test("a deleted account moves to the trash and comes back unchanged", () => {
  const before = vault();
  const deleted = normalizeState(trashAccounts(before, ["a"], 9000));
  assert.deepEqual(ids(deleted.accounts), ["b", "c"]);
  assert.deepEqual(ids(deleted.trash), ["a"]);
  assert.equal(deleted.trash[0].deletedAt, 9000);

  const restored = normalizeState(restoreFromTrash(deleted, ["a"], 10000));
  assert.deepEqual(restored.trash, []);
  const original = before.accounts.find((item) => item.id === "a");
  assert.deepEqual(restored.accounts.find((item) => item.id === "a"), { ...original, updatedAt: 10000 });
});

test("several accounts are restored or deleted at once", () => {
  const deleted = trashAccounts(vault(), ["a", "b", "c"]);
  assert.deepEqual(ids(restoreFromTrash(deleted, ["a", "c"]).accounts), ["a", "c"]);
  assert.deepEqual(ids(deleteFromTrash(deleted, ["a", "c"]).trash), ["b"]);
});

test("a restored account leaves a group that no longer exists", () => {
  const deleted = trashAccounts(vault(), ["a"]);
  assert.equal(restoreFromTrash({ ...deleted, groups: [] }, ["a"]).accounts.find((item) => item.id === "a").groupId, "");
});

test("accounts leave the trash after 30 days", () => {
  const deleted = trashAccounts(vault(), ["a"], 100 * DAY);
  assert.equal(trashDaysLeft(deleted.trash[0], 100 * DAY), TRASH_DAYS);
  assert.equal(removeExpiredTrash(deleted, 130 * DAY - 1), deleted);
  assert.deepEqual(removeExpiredTrash(deleted, 130 * DAY).trash, []);
});

test("vaults saved before the trash existed still open", () => {
  assert.deepEqual(normalizeState({ accounts: [account("a")] }).trash, []);
});

test("an account in use is never in the trash too", () => {
  assert.deepEqual(vault({ trash: [account("a", { deletedAt: 9000 })] }).trash, []);
});

test("exported files leave out the trash", () => {
  const backup = createPlainBackup(trashAccounts(vault(), ["a"]));
  assert.equal("trash" in backup.data, false);
  assert.deepEqual(ids(backup.data.accounts), ["b", "c"]);
});

test("replacing the vault with a backup sends the other accounts to the trash", () => {
  const current = normalizeState(trashAccounts(vault(), ["c"]));
  const restored = restoreBackup(current, createPlainBackup(vault({ accounts: [account("a")] })), "replace");
  assert.deepEqual(ids(restored.accounts), ["a"]);
  assert.deepEqual(ids(restored.trash), ["b", "c"]);
});

test("merging a backup keeps the trash", () => {
  const current = normalizeState(trashAccounts(vault(), ["c"]));
  const restored = restoreBackup(current, createPlainBackup(vault({ accounts: [account("d")] })), "merge");
  assert.deepEqual(ids(restored.trash), ["c"]);
});
