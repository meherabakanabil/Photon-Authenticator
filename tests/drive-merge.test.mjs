import test from "node:test";
import assert from "node:assert/strict";
import { cleanRemoteVault, describeVault, isSameVault, mergeVaults } from "../src/shared/drive-merge.js";
import { createAccount, createGroup, createTrashItem } from "../src/shared/models.js";

const account = (id, patch = {}) => createAccount({
  id, name: `${id}@example.com`, issuer: id, secret: "JBSWY3DPEHPK3PXP", createdAt: 1000, updatedAt: 5000, customOrder: 1, ...patch
});
const group = (id, patch = {}) => createGroup({ id, name: id, createdAt: 1000, updatedAt: 5000, ...patch });
const vault = (accounts = [], groups = [], deleted = {}) => ({ accounts, groups, deleted });
const ids = (items) => items.map((item) => item.id).sort();

test("first sync keeps the accounts of both sides", () => {
  const merged = mergeVaults({ local: vault([account("a")]), remote: vault([account("b")]) });
  assert.deepEqual(ids(merged.accounts), ["a", "b"]);
});

test("first sync never deletes what this device already has", () => {
  const merged = mergeVaults({ local: vault([account("a")]), remote: vault([], [], { a: 999999 }) });
  assert.deepEqual(ids(merged.accounts), ["a"]);
  assert.deepEqual(merged.deleted, {});
});

test("the same account added on two devices becomes one", () => {
  const merged = mergeVaults({
    local: vault([account("a", { issuer: "GitHub", name: "me" })]),
    remote: vault([account("b", { issuer: "github", name: "Me" })])
  });
  assert.deepEqual(ids(merged.accounts), ["b"]);
});

test("groups with the same name are joined and keep their accounts", () => {
  const merged = mergeVaults({
    local: vault([account("a", { groupId: "g1" })], [group("g1", { name: "Work" })]),
    remote: vault([], [group("g2", { name: "work" })])
  });
  assert.deepEqual(ids(merged.groups), ["g2"]);
  assert.equal(merged.accounts[0].groupId, "g2");
});

test("a deletion on this device reaches the file", () => {
  const before = vault([account("a"), account("b")]);
  const merged = mergeVaults({ local: vault([account("a")]), remote: before, base: describeVault(before), now: 9000 });
  assert.deepEqual(ids(merged.accounts), ["a"]);
  assert.equal(merged.deleted.b, 9000);
});

test("a deletion on another device reaches this one", () => {
  const before = vault([account("a"), account("b")]);
  const merged = mergeVaults({ local: before, remote: vault([account("a")], [], { b: 9000 }), base: describeVault(before) });
  assert.deepEqual(ids(merged.accounts), ["a"]);
});

test("an account missing from the file without a recorded deletion is kept", () => {
  const before = vault([account("a"), account("b")]);
  const merged = mergeVaults({ local: before, remote: vault([account("a")]), base: describeVault(before) });
  assert.deepEqual(ids(merged.accounts), ["a", "b"]);
});

test("a stale copy of the vault cannot delete accounts", () => {
  const before = vault([account("a"), account("b")]);
  const merged = mergeVaults({ local: vault([account("a")]), remote: before, base: describeVault(before), stale: true });
  assert.deepEqual(ids(merged.accounts), ["a", "b"]);
});

test("an account restored after its deletion stays", () => {
  const merged = mergeVaults({
    local: vault([account("a")]),
    remote: vault([], [], { a: 9000 }),
    base: describeVault(vault()),
    deleted: { a: 9000 },
    now: 10000
  });
  assert.deepEqual(ids(merged.accounts), ["a"]);
  assert.deepEqual(merged.deleted, {});
});

test("using an account does not undo a rename made on another device", () => {
  const base = describeVault(vault([account("a")]));
  const renamed = account("a", { name: "new name", updatedAt: 6000 });
  const used = account("a", { usageCount: 1, lastUsed: 7000, updatedAt: 7000 });
  for (const [local, remote] of [[renamed, used], [used, renamed]]) {
    const [result] = mergeVaults({ local: vault([local]), remote: vault([remote]), base }).accounts;
    assert.equal(result.name, "new name");
    assert.equal(result.usageCount, 1);
    assert.equal(result.lastUsed, 7000);
  }
});

test("moving an account does not undo a rename, and the other way round", () => {
  const base = describeVault(vault([account("a")]));
  const renamed = account("a", { name: "new name", updatedAt: 6000 });
  const moved = account("a", { customOrder: 9, updatedAt: 7000 });
  for (const [local, remote] of [[renamed, moved], [moved, renamed]]) {
    const [result] = mergeVaults({ local: vault([local]), remote: vault([remote]), base }).accounts;
    assert.equal(result.name, "new name");
    assert.equal(result.customOrder, 9);
  }
});

test("a HOTP counter never goes back", () => {
  const base = describeVault(vault([account("a", { type: "HOTP", counter: 5 })]));
  const local = account("a", { type: "HOTP", counter: 7, updatedAt: 6000 });
  const remote = account("a", { type: "HOTP", counter: 6, name: "new name", updatedAt: 7000 });
  const [result] = mergeVaults({ local: vault([local]), remote: vault([remote]), base }).accounts;
  assert.equal(result.counter, 7);
  assert.equal(result.name, "new name");
});

test("when both devices edit an account, the latest edit wins", () => {
  const base = describeVault(vault([account("a")]));
  const [result] = mergeVaults({
    local: vault([account("a", { name: "older", updatedAt: 6000 })]),
    remote: vault([account("a", { name: "newer", updatedAt: 7000 })]),
    base
  }).accounts;
  assert.equal(result.name, "newer");
});

const trashed = (id, patch = {}) => createTrashItem({ ...account(id), updatedAt: 6000, deletedAt: 6000, ...patch });
const withTrash = (accounts, trash, deleted = {}) => ({ ...vault(accounts, [], deleted), trash });

test("moving an account to the trash reaches the other device", () => {
  const before = vault([account("a")]);
  for (const [local, remote] of [[withTrash([], [trashed("a")]), before], [before, withTrash([], [trashed("a")])]]) {
    const merged = mergeVaults({ local, remote, base: describeVault(before) });
    assert.deepEqual(ids(merged.accounts), []);
    assert.deepEqual(ids(merged.trash), ["a"]);
    assert.deepEqual(merged.deleted, {});
  }
});

test("restoring an account from the trash reaches the other device", () => {
  const before = withTrash([], [trashed("a")]);
  const restored = vault([account("a", { updatedAt: 7000 })]);
  for (const [local, remote] of [[restored, before], [before, restored]]) {
    const merged = mergeVaults({ local, remote, base: describeVault(before) });
    assert.deepEqual(ids(merged.accounts), ["a"]);
    assert.deepEqual(merged.trash, []);
  }
});

test("deleting for good reaches the other device", () => {
  const before = withTrash([], [trashed("a")]);
  const emptied = mergeVaults({ local: withTrash([], []), remote: before, base: describeVault(before), now: 9000 });
  assert.deepEqual(emptied.trash, []);
  assert.equal(emptied.deleted.a, 9000);
  const other = mergeVaults({ local: before, remote: emptied, base: describeVault(before) });
  assert.deepEqual([...other.accounts, ...other.trash], []);
});

test("an account restored on one device survives being deleted for good on another", () => {
  const before = withTrash([], [trashed("a")]);
  const restored = vault([account("a", { updatedAt: 7000 })]);
  const base = describeVault(before);
  assert.deepEqual(ids(mergeVaults({ local: withTrash([], []), remote: restored, base, now: 9000 }).accounts), ["a"]);
  const kept = mergeVaults({ local: restored, remote: withTrash([], [], { a: 9000 }), base, now: 9500 });
  assert.deepEqual(ids(kept.accounts), ["a"]);
  assert.deepEqual(kept.deleted, {});
});

test("first sync keeps an account that is in use on either device", () => {
  const inUse = vault([account("a")]);
  const inTrash = withTrash([], [trashed("a")]);
  for (const [local, remote] of [[inUse, inTrash], [inTrash, inUse]]) {
    const merged = mergeVaults({ local, remote });
    assert.deepEqual(ids(merged.accounts), ["a"]);
    assert.deepEqual(merged.trash, []);
  }
});

test("an account added again does not join its old copy in the trash", () => {
  const before = withTrash([], [trashed("a")]);
  const again = account("new", { issuer: "a", name: "a@example.com" });
  const merged = mergeVaults({ local: vault([again]), remote: before, base: null });
  assert.deepEqual(ids(merged.accounts), ["new"]);
  assert.deepEqual(ids(merged.trash), ["a"]);
});

test("a file from a version without a trash still works", () => {
  assert.deepEqual(cleanRemoteVault({ accounts: [account("a")] }).trash, []);
  const read = cleanRemoteVault(withTrash([account("a")], [trashed("b"), { id: "c" }]));
  assert.deepEqual(ids(read.trash), ["b"]);
  assert.equal(read.trash[0].deletedAt, 6000);
});

test("merging the same vault again changes nothing", () => {
  const same = vault([account("a"), account("b")], [group("g")]);
  const merged = mergeVaults({ local: same, remote: same, base: describeVault(same) });
  assert.ok(isSameVault(merged, same));
});

test("a changed file cannot bring in broken accounts or remote icons", () => {
  const clean = cleanRemoteVault({
    accounts: [null, { id: "a" }, { id: 5, secret: "X" }, {
      id: "b", secret: "JBSWY3DPEHPK3PXP", updatedAt: "nonsense", icon: { type: "custom", data: "https://example.com/pixel.png" }
    }],
    groups: "nonsense",
    deleted: { a: "nonsense", c: 5 }
  });
  assert.deepEqual(ids(clean.accounts), ["b"]);
  assert.equal(clean.accounts[0].icon.type, "none");
  assert.deepEqual(clean.groups, []);
  assert.deepEqual({ ...clean.deleted }, { c: 5 });
});
