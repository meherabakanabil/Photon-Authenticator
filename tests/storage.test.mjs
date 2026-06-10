import test from "node:test";
import assert from "node:assert/strict";
import { normalizeState } from "../src/shared/storage.js";

test("repairs newly created low custom order so it appears last", () => {
  const state = normalizeState({
    accounts: [
      { id: "discord", issuer: "Discord", secret: "JBSWY3DPEHPK3PXP", customOrder: 0, createdAt: 4000, updatedAt: 4000 },
      { id: "instagram", issuer: "instagram", secret: "JBSWY3DPEHPK3PXQ", customOrder: 1, createdAt: 1000, updatedAt: 1000 },
      { id: "x", issuer: "X", secret: "JBSWY3DPEHPK3PXR", customOrder: 2, createdAt: 2000, updatedAt: 2000 },
      { id: "facebook", issuer: "facebook", secret: "JBSWY3DPEHPK3PXS", customOrder: 3, createdAt: 3000, updatedAt: 3000 }
    ]
  });

  assert.equal(state.accounts.find((account) => account.id === "discord").customOrder, 4);
});

test("does not repair accounts that were manually reordered", () => {
  const state = normalizeState({
    accounts: [
      { id: "discord", issuer: "Discord", secret: "JBSWY3DPEHPK3PXP", customOrder: 0, createdAt: 4000, updatedAt: 6000 },
      { id: "instagram", issuer: "instagram", secret: "JBSWY3DPEHPK3PXQ", customOrder: 1, createdAt: 1000, updatedAt: 5000 }
    ]
  });

  assert.equal(state.accounts.find((account) => account.id === "discord").customOrder, 0);
});
