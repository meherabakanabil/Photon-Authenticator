export function applyTheme(settings) {
  const theme = settings.theme || {};
  const mode = theme.mode || "system";
  let resolvedMode = mode;
  if (mode === "system") {
    resolvedMode = window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }
  const accent = theme.accentColors?.[resolvedMode] || theme.accentColors?.[mode] || "#66e3a1";
  document.documentElement.dataset.theme = resolvedMode;
  document.documentElement.style.setProperty("--accent", accent);
  document.documentElement.style.setProperty("--accent-rgb", hexToRgb(accent).join(" "));
  const width = getPopupWidth(settings.popupWidth);
  if (width) document.documentElement.style.setProperty("--popup-width", `${width}px`);
}

export function getPopupWidth(popupWidth = {}) {
  if (popupWidth.mode === "compact") return 360;
  if (popupWidth.mode === "custom") return Math.min(720, Math.max(340, Number(popupWidth.custom) || 460));
  return 440;
}

function hexToRgb(hex) {
  const clean = String(hex || "#66e3a1").replace("#", "");
  const value = Number.parseInt(clean.length === 3 ? clean.split("").map((char) => char + char).join("") : clean, 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}
