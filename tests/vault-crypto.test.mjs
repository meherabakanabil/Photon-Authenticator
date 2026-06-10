import assert from "node:assert/strict";
import { test } from "node:test";
import { isLocalVaultEnvelope, openLocalVault, sealLocalVault } from "../src/shared/vault-crypto.js";

test("seals local vault state without storing plaintext secrets", async () => {
  const state = {
    accounts: [
      {
        issuer: "Example",
        name: "alice@example.com",
        secret: "JBSWY3DPEHPK3PXP",
        note: "private recovery note"
      }
    ],
    settings: { theme: { mode: "dark" } }
  };

  const sealed = await sealLocalVault(state);
  const serialized = JSON.stringify(sealed);

  assert.equal(isLocalVaultEnvelope(sealed), true);
  assert.equal(sealed.cipher, "AES-256-GCM");
  assert.doesNotMatch(serialized, /JBSWY3DPEHPK3PXP/);
  assert.doesNotMatch(serialized, /alice@example\.com/);
  assert.doesNotMatch(serialized, /private recovery note/);
  assert.deepEqual(await openLocalVault(sealed), state);
});
