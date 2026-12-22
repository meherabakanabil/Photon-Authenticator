import test from "node:test";
import assert from "node:assert/strict";
import { SORT_MODES } from "../src/shared/constants.js";
import { filterAccounts, sortAccounts } from "../src/shared/sorting.js";

const accounts = [
  { id: "1", issuer: "Beta", name: "zed", url: "https://beta.test", groupId: "g1", note: "ops", usageCount: 4, lastUsed: 10, customOrder: 2 },
  { id: "2", issuer: "Alpha", name: "amy", url: "https://alpha.test", groupId: "", note: "personal", usageCount: 8, lastUsed: 20, customOrder: 1 },
  { id: "3", issuer: "Alpha", name: "bob", url: "https://alpha.test", groupId: "g1", note: "backup", usageCount: 1, lastUsed: 30, customOrder: 3 }
];

test("filters accounts by group and search text", () => {
  assert.deepEqual(filterAccounts(accounts, { groupId: "g1", query: "ops" }).map((account) => account.id), ["1"]);
  assert.deepEqual(filterAccounts(accounts, { groupId: "ungrouped", query: "alpha" }).map((account) => account.id), ["2"]);
  assert.deepEqual(filterAccounts(accounts, { groupId: "all", query: "work", groups: [{ id: "g1", name: "Work" }] }).map((account) => account.id), ["1", "3"]);
});

test("sorts accounts by configured modes", () => {
  assert.deepEqual(sortAccounts(accounts, SORT_MODES.ACCOUNT_ASC).map((account) => account.id), ["2", "3", "1"]);
  assert.deepEqual(sortAccounts(accounts, SORT_MODES.CUSTOM).map((account) => account.id), ["2", "1", "3"]);
});

test("sorts custom order with numeric string values", () => {
  assert.deepEqual(sortAccounts([
    { id: "old", customOrder: "8" },
    { id: "new", customOrder: 9 },
    { id: "first", customOrder: "1" }
  ], SORT_MODES.CUSTOM).map((account) => account.id), ["first", "old", "new"]);
});
