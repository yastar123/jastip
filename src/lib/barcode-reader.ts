const BARCODE_FORMATS = ["code_128", "code_39", "ean_13", "ean_8", "qr_code"];

type DetectedBarcode = { rawValue: string };
type NativeBarcodeDetector = {
  detect: (source: HTMLVideoElement | HTMLImageElement) => Promise<DetectedBarcode[]>;
};
type NativeBarcodeDetectorConstructor = {
  new (options?: { formats: string[] }): NativeBarcodeDetector;
  getSupportedFormats: () => Promise<string[]>;
};

function getNativeBarcodeDetector(): NativeBarcodeDetectorConstructor | null {
  if (typeof window === "undefined") return null;
  return (
    (window as Window & { BarcodeDetector?: NativeBarcodeDetectorConstructor }).BarcodeDetector ??
    null
  );
}

export async function createNativeBarcodeDetector(): Promise<NativeBarcodeDetector | null> {
  const BarcodeDetector = getNativeBarcodeDetector();
  if (!BarcodeDetector) return null;
  try {
    const supportedFormats = await BarcodeDetector.getSupportedFormats();
    const formats = BARCODE_FORMATS.filter((format) => supportedFormats.includes(format));
    return formats.length === BARCODE_FORMATS.length ? new BarcodeDetector({ formats }) : null;
  } catch {
    return null;
  }
}

export async function createZxingBarcodeReader() {
  const { BarcodeFormat, BrowserMultiFormatReader } = await import("@zxing/browser");
  const reader = new BrowserMultiFormatReader();
  reader.possibleFormats = [
    BarcodeFormat.CODE_128,
    BarcodeFormat.CODE_39,
    BarcodeFormat.EAN_13,
    BarcodeFormat.EAN_8,
    BarcodeFormat.QR_CODE,
  ];
  return reader;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        resolve(reader.result);
      } else {
        reject(new Error("File gambar tidak menghasilkan data."));
      }
    };
    reader.onerror = () => reject(new Error("Gagal membaca file gambar."));
    reader.readAsDataURL(file);
  });
}

export async function readBarcodeFromImage(file: File): Promise<string | null> {
  const dataUrl = await readFileAsDataUrl(file);
  const detector = await createNativeBarcodeDetector();
  if (detector) {
    try {
      const image = new Image();
      image.src = dataUrl;
      await image.decode();
      const [barcode] = await detector.detect(image);
      if (barcode?.rawValue) return barcode.rawValue;
    } catch {
      // Fall through to the lazy ZXing reader for unsupported image decoding.
    }
  }

  const reader = await createZxingBarcodeReader();
  try {
    const result = await reader.decodeFromImageUrl(dataUrl);
    return result.getText();
  } catch {
    return null;
  }
}
