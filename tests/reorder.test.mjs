import test from "node:test";
import assert from "node:assert/strict";
import { applyCustomOrder, reorderIds } from "../src/shared/reorder.js";

test("reorders ids by pointer drop target", () => {
  assert.deepEqual(reorderIds(["a", "b", "c"], "c", "a"), ["c", "a", "b"]);
});

test("applies persisted customOrder only to scoped accounts", () => {
  const accounts = [
    { id: "a", customOrder: 0 },
    { id: "b", customOrder: 1 },
    { id: "c", customOrder: 2 }
  ];
  const next = applyCustomOrder(accounts, ["c", "a"], ["a", "c"]);
  assert.equal(next.find((account) => account.id === "c").customOrder, 0);
  assert.equal(next.find((account) => account.id === "a").customOrder, 1);
  assert.equal(next.find((account) => account.id === "b").customOrder, 1);
});
