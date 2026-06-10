import { accountDuplicateKey, createAccount, nextAccountCustomOrder } from "./models.js";
import { createGeneratedIcon } from "./icons.js";
import { parseOtpEntriesFromText } from "./otpauth.js";

export function importQrTextIntoState(state, text) {
  const parsed = parseOtpEntriesFromText(text);
  const existing = new Set(state.accounts.map(accountDuplicateKey));
  let importedCount = 0;
  let duplicateCount = 0;

  for (const entry of parsed.entries) {
    const key = accountDuplicateKey(entry);
    if (existing.has(key)) {
      duplicateCount += 1;
      continue;
    }
    state.accounts.push(createAccount({
      ...entry,
      customOrder: nextAccountCustomOrder(state.accounts),
      icon: entry.icon?.type === "custom" ? entry.icon : createGeneratedIcon()
    }));
    existing.add(key);
    importedCount += 1;
  }

  return {
    importedCount,
    duplicateCount,
    errorCount: parsed.errors.length,
    foundCount: parsed.entries.length
  };
}
