export class PackageSearchInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PackageSearchInputError";
  }
}

export interface ParsedGroupPackageIds {
  ids: number[];
  truncated: boolean;
}

const GROUP_QR_PREFIX = "JAJ-GRUP-";
const MAX_GROUP_PACKAGE_IDS = 200;
const MAX_TRACKING_PACKAGE_ID = 2_147_483_647;

export function parseGroupPackageIds(value: string): ParsedGroupPackageIds {
  const validIds: number[] = [];
  const seenIds = new Set<number>();
  const tokens = value.slice(GROUP_QR_PREFIX.length).split("-");
  for (const token of tokens) {
    if (!/^[0-9]+$/.test(token)) continue;
    const id = Number(token);
    if (!Number.isSafeInteger(id) || id < 1 || id > MAX_TRACKING_PACKAGE_ID || seenIds.has(id)) {
      continue;
    }
    seenIds.add(id);
    validIds.push(id);
  }
  if (validIds.length === 0) {
    throw new PackageSearchInputError("Kode grup tidak berisi ID paket yang valid.");
  }
  return {
    ids: validIds.slice(0, MAX_GROUP_PACKAGE_IDS),
    truncated: validIds.length > MAX_GROUP_PACKAGE_IDS,
  };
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

  if (normalized.startsWith(GROUP_QR_PREFIX)) {
    if (normalized.length > 1000) {
      throw new PackageSearchInputError("Kode grup maksimal 1000 karakter.");
    }
    if (!/^[A-Z0-9._/-]+$/.test(normalized)) {
      throw new PackageSearchInputError(
        "Pencarian hanya menerima huruf, angka, tanda hubung, garis bawah, titik, atau garis miring.",
      );
    }
    parseGroupPackageIds(normalized);
    return normalized;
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
