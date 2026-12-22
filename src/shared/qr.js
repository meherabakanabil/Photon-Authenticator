import { parseOtpEntriesFromText } from "./otpauth.js";

export async function decodeQrImageFile(file) {
  const imageSource = await loadImageSourceFromFile(file);
  try {
    const text = await decodeQrTextFromImageSource(imageSource);
    return parseOtpEntriesFromText(text);
  } finally {
    imageSource.close?.();
  }
}

export async function startQrCameraScan(video, onResult, onError) {
  const detector = getBarcodeDetector();
  const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
  video.srcObject = stream;
  await video.play();
  let stopped = false;

  async function tick() {
    if (stopped) return;
    try {
      const codes = await detector.detect(video);
      const text = codes.map((code) => code.rawValue).filter(Boolean).join("\n");
      if (text) {
        const parsed = parseOtpEntriesFromText(text);
        if (parsed.entries.length) onResult(parsed);
      }
    } catch (error) {
      onError?.(error);
    }
    requestAnimationFrame(tick);
  }

  requestAnimationFrame(tick);
  return () => {
    stopped = true;
    for (const track of stream.getTracks()) track.stop();
    video.srcObject = null;
  };
}

function getBarcodeDetector() {
  if (!("BarcodeDetector" in globalThis)) {
    throw new Error("QR scanning requires Chrome's local BarcodeDetector API.");
  }
  return new BarcodeDetector({ formats: ["qr_code"] });
}

async function decodeQrTextFromImageSource(imageSource) {
  const nativeText = await detectWithBarcodeDetector(imageSource);
  if (nativeText) return nativeText;

  if (typeof globalThis.jsQR === "function" && globalThis.document) {
    for (const canvas of createDecodeCanvases(imageSource)) {
      const context = canvas.getContext("2d", { alpha: false, willReadFrequently: true });
      const text = decodeCanvasWithJsQr(context, canvas.width, canvas.height);
      if (text) return text;
    }
    return "";
  }

  if ("BarcodeDetector" in globalThis) return "";
  throw new Error("QR decoder is not available. Reload Photon and try again.");
}

async function detectWithBarcodeDetector(imageSource) {
  if (!("BarcodeDetector" in globalThis)) return "";
  try {
    const detector = getBarcodeDetector();
    const codes = await detector.detect(imageSource);
    return codes.map((code) => code.rawValue).filter(Boolean).join("\n");
  } catch {
    return "";
  }
}

async function loadImageSourceFromFile(file) {
  if (typeof createImageBitmap === "function") {
    try {
      return await createImageBitmap(file);
    } catch {
      // Fall through to an HTMLImageElement loader for formats createImageBitmap cannot read.
    }
  }
  return loadImageElementFromFile(file);
}

function loadImageElementFromFile(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Could not read the selected QR image."));
    };
    image.src = url;
  });
}

function createDecodeCanvases(imageSource) {
  const width = imageSource.width || imageSource.naturalWidth;
  const height = imageSource.height || imageSource.naturalHeight;
  const maxDimension = Math.max(width, height);
  const scales = new Set([1]);
  if (maxDimension > 1800) scales.add(1800 / maxDimension);
  if (maxDimension > 1100) scales.add(1100 / maxDimension);
  if (maxDimension < 900) scales.add(Math.min(3, 900 / maxDimension));
  if (maxDimension < 500) scales.add(Math.min(4, 1000 / maxDimension));

  return [...scales]
    .filter((scale) => Number.isFinite(scale) && scale > 0)
    .map((scale) => drawToCanvas(imageSource, Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)), scale > 1));
}

function drawToCanvas(imageSource, width, height, pixelated = false) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { alpha: false, willReadFrequently: true });
  context.imageSmoothingEnabled = !pixelated;
  context.drawImage(imageSource, 0, 0, width, height);
  return canvas;
}

function decodeCanvasWithJsQr(context, width, height) {
  const imageData = context.getImageData(0, 0, width, height);
  const raw = decodeImageDataWithJsQr(imageData.data, width, height);
  if (raw) return raw;

  const highContrast = highContrastImageData(imageData.data);
  const contrast = decodeImageDataWithJsQr(highContrast, width, height);
  if (contrast) return contrast;

  const inverted = invertImageData(highContrast);
  return decodeImageDataWithJsQr(inverted, width, height);
}

function decodeImageDataWithJsQr(data, width, height) {
  const code = globalThis.jsQR(data, width, height, { inversionAttempts: "attemptBoth" });
  return code?.data || "";
}

function highContrastImageData(data) {
  const output = new Uint8ClampedArray(data.length);
  let min = 255;
  let max = 0;
  for (let index = 0; index < data.length; index += 4) {
    const luminance = luminanceOf(data[index], data[index + 1], data[index + 2]);
    min = Math.min(min, luminance);
    max = Math.max(max, luminance);
  }
  const threshold = min + ((max - min) * 0.52);
  for (let index = 0; index < data.length; index += 4) {
    const value = luminanceOf(data[index], data[index + 1], data[index + 2]) > threshold ? 255 : 0;
    output[index] = value;
    output[index + 1] = value;
    output[index + 2] = value;
    output[index + 3] = 255;
  }
  return output;
}

function invertImageData(data) {
  const output = new Uint8ClampedArray(data.length);
  for (let index = 0; index < data.length; index += 4) {
    output[index] = 255 - data[index];
    output[index + 1] = 255 - data[index + 1];
    output[index + 2] = 255 - data[index + 2];
    output[index + 3] = data[index + 3];
  }
  return output;
}

function luminanceOf(red, green, blue) {
  return (red * 0.299) + (green * 0.587) + (blue * 0.114);
}
