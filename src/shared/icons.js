export const GENERATED_ICON_COLORS = [
  "#55d18d",
  "#4db7f2",
  "#a78bfa",
  "#f59e75",
  "#f2c94c",
  "#56c7b8",
  "#f472b6"
];

export const THEME_CONTRAST_ICON_COLOR = "theme-contrast";

export function randomGeneratedIconColor() {
  return GENERATED_ICON_COLORS[Math.floor(Math.random() * GENERATED_ICON_COLORS.length)];
}

export function createGeneratedIcon(color = randomGeneratedIconColor()) {
  return {
    type: "generated",
    color,
    data: ""
  };
}

export function isUsableIconRingColor(color) {
  const match = String(color || "").trim().match(/^#([0-9a-f]{6})$/i);
  if (!match) return false;
  const red = Number.parseInt(match[1].slice(0, 2), 16);
  const green = Number.parseInt(match[1].slice(2, 4), 16);
  const blue = Number.parseInt(match[1].slice(4, 6), 16);
  return !isNeutralIconColor(red, green, blue);
}

export function isThemeContrastIconColor(color) {
  return color === THEME_CONTRAST_ICON_COLOR;
}

export async function createCustomIconFromFile(file, maxSize = 96) {
  const image = await createImageBitmap(file);
  const canvas = drawImageToCanvas(image, maxSize);
  const context = canvas.getContext("2d", { alpha: true });
  const color = dominantColorFromContext(context, canvas.width, canvas.height);
  const blob = await canvas.convertToBlob({ type: "image/webp", quality: 0.84 });
  return {
    type: "custom",
    data: await blobToDataUrl(blob),
    color: isThemeContrastIconColor(color) ? "" : color,
    colorMode: isThemeContrastIconColor(color) ? THEME_CONTRAST_ICON_COLOR : ""
  };
}

export async function dominantColorFromDataUrl(dataUrl, maxSize = 64) {
  const blob = await (await fetch(dataUrl)).blob();
  const image = await createImageBitmap(blob);
  const canvas = drawImageToCanvas(image, maxSize);
  const context = canvas.getContext("2d", { alpha: true });
  return dominantColorFromContext(context, canvas.width, canvas.height);
}

export function initialsForAccount(account) {
  const source = account.issuer || account.name || "?";
  return source
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("") || "?";
}

export async function resizeIconFile(file, maxSize = 96) {
  return (await createCustomIconFromFile(file, maxSize)).data;
}

function drawImageToCanvas(image, maxSize) {
  const scale = Math.min(1, maxSize / Math.max(image.width, image.height));
  const width = Math.max(1, Math.round(image.width * scale));
  const height = Math.max(1, Math.round(image.height * scale));
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext("2d", { alpha: true });
  context.drawImage(image, 0, 0, width, height);
  return canvas;
}

function dominantColorFromContext(context, width, height) {
  const pixels = context.getImageData(0, 0, width, height).data;
  const buckets = new Map();
  for (let index = 0; index < pixels.length; index += 4) {
    const alpha = pixels[index + 3];
    if (alpha < 80) continue;
    const red = pixels[index];
    const green = pixels[index + 1];
    const blue = pixels[index + 2];
    const key = `${red >> 4},${green >> 4},${blue >> 4}`;
    const bucket = buckets.get(key) || { count: 0, red: 0, green: 0, blue: 0 };
    bucket.count += 1;
    bucket.red += red;
    bucket.green += green;
    bucket.blue += blue;
    buckets.set(key, bucket);
  }

  const sortedBuckets = [...buckets.values()].sort((first, second) => second.count - first.count);
  if (sortedBuckets.length && sortedBuckets.every((bucket) => {
    const red = Math.round(bucket.red / bucket.count);
    const green = Math.round(bucket.green / bucket.count);
    const blue = Math.round(bucket.blue / bucket.count);
    return isNeutralIconColor(red, green, blue);
  })) {
    return THEME_CONTRAST_ICON_COLOR;
  }
  const dominant = sortedBuckets.find((bucket) => {
    const red = Math.round(bucket.red / bucket.count);
    const green = Math.round(bucket.green / bucket.count);
    const blue = Math.round(bucket.blue / bucket.count);
    return !isNeutralIconColor(red, green, blue);
  });
  if (!dominant) return randomGeneratedIconColor();

  return rgbToHex(
    Math.round(dominant.red / dominant.count),
    Math.round(dominant.green / dominant.count),
    Math.round(dominant.blue / dominant.count)
  );
}

function isNeutralIconColor(red, green, blue) {
  const lightness = (red + green + blue) / 3;
  const spread = Math.max(red, green, blue) - Math.min(red, green, blue);
  return spread <= 42 || (lightness >= 232 && spread <= 54) || (lightness <= 34 && spread <= 54);
}

function rgbToHex(red, green, blue) {
  return `#${[red, green, blue].map((value) => value.toString(16).padStart(2, "0")).join("")}`;
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}
