import { accountDuplicateKey, createAccount, nextAccountCustomOrder } from "./models.js";
import { createGeneratedIcon, randomGeneratedIconColor } from "./icons.js";
import { parseOtpEntriesFromText } from "./otpauth.js";

export function importQrTextIntoState(state, text) {
  const parsed = parseOtpEntriesFromText(text);
  const existing = new Set(state.accounts.map(accountDuplicateKey));
  const usedIconColors = generatedIconColorSet(state.accounts);
  let importedCount = 0;
  let duplicateCount = 0;

  for (const entry of parsed.entries) {
    const key = accountDuplicateKey(entry);
    if (existing.has(key)) {
      duplicateCount += 1;
      continue;
    }
    const icon = entry.icon?.type === "custom"
      ? entry.icon
      : createGeneratedIcon(randomGeneratedIconColor(usedIconColors));
    if (icon.type === "generated" && icon.color) usedIconColors.add(icon.color.toLowerCase());
    state.accounts.push(createAccount({
      ...entry,
      customOrder: nextAccountCustomOrder(state.accounts),
      icon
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

function generatedIconColorSet(accounts = []) {
  return new Set(accounts
    .filter((account) => account.icon?.type === "generated" && account.icon.color)
    .map((account) => account.icon.color.toLowerCase()));
}
