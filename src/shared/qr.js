import { parseOtpEntriesFromText } from "./otpauth.js";

export async function decodeQrImageFile(file) {
  const bitmap = await createImageBitmap(file);
  const text = await decodeQrTextFromImageSource(bitmap);
  return parseOtpEntriesFromText(text);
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
  if ("BarcodeDetector" in globalThis) {
    try {
      const detector = getBarcodeDetector();
      const codes = await detector.detect(imageSource);
      const text = codes.map((code) => code.rawValue).filter(Boolean).join("\n");
      if (text) return text;
    } catch {
      // Fall through to bundled decoder when available.
    }
  }

  if (typeof globalThis.jsQR === "function" && globalThis.document) {
    const canvas = document.createElement("canvas");
    canvas.width = imageSource.width;
    canvas.height = imageSource.height;
    const context = canvas.getContext("2d", { alpha: false });
    context.drawImage(imageSource, 0, 0);
    const imageData = context.getImageData(0, 0, canvas.width, canvas.height);
    const code = globalThis.jsQR(imageData.data, canvas.width, canvas.height, { inversionAttempts: "attemptBoth" });
    return code?.data || "";
  }

  throw new Error("QR decoder is not available. Reload Photon and try again.");
}
