export class PackageSearchInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PackageSearchInputError";
  }
}

export function normalizePackageSearchInput(value: string): string {
  const withoutControlCharacters = value
    .split("")
    .filter((character) => {
      const code = character.charCodeAt(0);
      return code >= 32 && code !== 127;
    })
    .join("");
  const normalized = withoutControlCharacters.trim().toUpperCase();

  if (normalized.startsWith("JAJ-GRUP-")) {
    throw new PackageSearchInputError(
      "QR grup tidak dikenali di sini. Minta staf memindai barcode paket individual atau mengetik resi.",
    );
  }
  if (normalized.length < 5) {
    throw new PackageSearchInputError("Masukkan minimal 5 karakter untuk mencari paket.");
  }
  if (normalized.length > 64 || !/^[A-Z0-9._/-]+$/.test(normalized)) {
    throw new PackageSearchInputError(
      "Pencarian hanya menerima 5–64 karakter berupa huruf, angka, tanda hubung, garis bawah, titik, atau garis miring.",
    );
  }
  return normalized;
}
