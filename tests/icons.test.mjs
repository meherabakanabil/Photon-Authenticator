import test from "node:test";
import assert from "node:assert/strict";
import { GENERATED_ICON_COLORS, randomGeneratedIconColor } from "../src/shared/icons.js";

test("generated icon palette has enough color variety", () => {
  assert.ok(GENERATED_ICON_COLORS.length >= 30);
  assert.equal(new Set(GENERATED_ICON_COLORS.map((color) => color.toLowerCase())).size, GENERATED_ICON_COLORS.length);
});

test("generated icon randomizer avoids colors already in use when possible", () => {
  const remaining = GENERATED_ICON_COLORS[GENERATED_ICON_COLORS.length - 1];
  const avoidColors = new Set(GENERATED_ICON_COLORS.slice(0, -1).map((color) => color.toLowerCase()));

  assert.equal(randomGeneratedIconColor(avoidColors), remaining);
});
