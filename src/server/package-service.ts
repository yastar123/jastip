import {
  type AdminPackageStatus,
  type DataSourceColumnMapping,
  type DataSourceSyncSummary,
  type NormalizedPackage,
  type PublicTrackingResult,
} from "../lib/tracking";
import { type AppCMSData } from "../lib/cms-types";
import {
  getCMSData,
  queryPublicPackages,
  resolveServiceRoute,
  type PublicPackageQuery,
  type PublicPackageRow,
} from "./db";
import {
  findResisByCustomerNameInGoogleSheet,
  isResiInGoogleSheet,
  parseCsvRows,
} from "./google-sheets";
import {
  getDataSourceInternalById,
  getOperationalSettings,
  listCachedPackages,
  listStoredDataSources,
  replacePackagesForSource,
  saveOperationalSettings,
  type StoredDataSource,
  updateDataSourceSyncResult,
} from "./ops-store";
import { decryptSecret, validateGoogleDataSourceUrl } from "./security";

export interface DataSourceTestResult {
  ok: boolean;
  message: string;
  rowCount: number;
  detectedHeaders: string[];
  missingColumns: string[];
  sampleRows: Array<{ resi: string; customerName: string; date: string | null; status: string }>;
}

export interface AdminPackageSearchResult {
  results: NormalizedPackage[];
  isAmbiguous: boolean;
  distinctCustomers: string[];
  windowMonths: number;
  includeAllHistory: boolean;
  excludedByWindowCount: number;
  lastSyncedAt: string | null;
}

export interface AdminPackageFilterQuery {
  service?: string;
  from?: string;
  to?: string;
  warehouse?: string;
  status?: string;
  search?: string;
  includeAllHistory?: boolean;
}

export interface AdminPackageFilterResult {
  packages: NormalizedPackage[];
  total: number;
  windowMonths: number;
  includeAllHistory: boolean;
  excludedByWindowCount: number;
  lastSyncedAt: string | null;
  availableServices: string[];
  availableWarehouses: string[];
}

const INDONESIAN_MONTHS: Record<string, number> = {
  jan: 1,
  januari: 1,
  feb: 2,
  februari: 2,
  mar: 3,
  maret: 3,
  apr: 4,
  april: 4,
  mei: 5,
  may: 5,
  jun: 6,
  juni: 6,
  jul: 7,
  juli: 7,
  agu: 8,
  agt: 8,
  agustus: 8,
  aug: 8,
  sep: 9,
  sept: 9,
  september: 9,
  okt: 10,
  oktober: 10,
  oct: 10,
  nov: 11,
  november: 11,
  des: 12,
  desember: 12,
  dec: 12,
};

export function normalizeHeaderName(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

export function normalizeDateIso(raw: string | null | undefined): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;

  // ISO YYYY-MM-DD or YYYY-MM-DDTHH:mm...
  const isoMatch = trimmed.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (isoMatch) {
    const [, y, m, d] = isoMatch;
    const month = Number(m);
    const day = Number(d);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${y}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    }
  }

  // DD/MM/YYYY or DD-MM-YYYY
  const dmyMatch = trimmed.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})/);
  if (dmyMatch) {
    const [, d, m, y] = dmyMatch;
    const day = Number(d);
    const month = Number(m);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${y}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    }
  }

  // "5 November 2026" or "05 Nov 2026"
  const textMatch = trimmed.match(/^(\d{1,2})\s+([a-zA-Z]+)\s+(\d{4})/);
  if (textMatch) {
    const [, d, monthWord, y] = textMatch;
    const month = INDONESIAN_MONTHS[monthWord!.toLowerCase()];
    const day = Number(d);
    if (month && day >= 1 && day <= 31) {
      return `${y}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    }
  }

  const parsed = new Date(trimmed);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toISOString().slice(0, 10);
  }

  return null;
}

export function isOnOrAfterSyncStartDate(
  rawDate: string | null | undefined,
  syncStartDate: string | null | undefined,
): boolean {
  const startIso = normalizeDateIso(syncStartDate);
  if (!startIso) return true;
  const rowIso = normalizeDateIso(rawDate);
  if (!rowIso) return true; // Keep rows that have no date column/value
  return rowIso >= startIso;
}

export function getSearchWindowCutoffIso(windowMonths: number, now = new Date()): string | null {
  if (!Number.isFinite(windowMonths) || windowMonths <= 0) return null;
  const cutoff = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  cutoff.setUTCMonth(cutoff.getUTCMonth() - Math.floor(windowMonths));
  return cutoff.toISOString().slice(0, 10);
}

export function isWithinSearchWindow(
  pkgDate: string | null | undefined,
  windowMonths: number,
  now = new Date(),
): boolean {
  const cutoff = getSearchWindowCutoffIso(windowMonths, now);
  if (!cutoff) return true;
  const normalized = normalizeDateIso(pkgDate);
  if (!normalized) return true;
  return normalized >= cutoff;
}

export function resolvePackageStatus(input: {
  rawStatus?: string | null;
  pickedUp?: boolean;
  arrivedAtDestination?: boolean;
  warehouseLocation?: string | null;
  hasWarehouseDate?: boolean;
}): {
  status: AdminPackageStatus;
  arrivedAtDestination: boolean;
  pickedUp: boolean;
} {
  const raw = (input.rawStatus ?? "")
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, "_");

  if (
    input.pickedUp ||
    ["SUDAH_DIAMBIL", "SUDAH_DIBAYAR", "SUDAH_DI_BAYAR", "LUNAS", "PAID", "DIAMBIL"].includes(raw)
  ) {
    return { status: "Sudah Diambil", arrivedAtDestination: true, pickedUp: true };
  }

  if (["BELUM_DIAMBIL", "BELUM_DIBAYAR", "MENUNGGU_PENGAMBILAN", "SIAP_DIAMBIL"].includes(raw)) {
    return { status: "Belum Diambil", arrivedAtDestination: true, pickedUp: false };
  }

  if (
    input.arrivedAtDestination ||
    ["TIBA_DI_MANOKWARI", "SUDAH_DIVERIFIKASI", "BISA_DIAMBIL", "TIBA"].includes(raw)
  ) {
    return { status: "Tiba di Manokwari", arrivedAtDestination: true, pickedUp: false };
  }

  if (
    [
      "SUDAH_DITERIMA_DI_GUDANG",
      "DITERIMA_DI_GUDANG",
      "DITERIMA_GUDANG",
      "TERIMA_GUDANG",
      "MASUK_GUDANG",
      "DITERIMA",
    ].includes(raw)
  ) {
    return { status: "Sudah Diterima di Gudang", arrivedAtDestination: false, pickedUp: false };
  }

  if (["DALAM_PERJALANAN", "TRANSIT", "ON_THE_WAY", "DIKIRIM", "BERANGKAT"].includes(raw)) {
    return { status: "Dalam Perjalanan", arrivedAtDestination: false, pickedUp: false };
  }

  if (
    input.hasWarehouseDate &&
    input.warehouseLocation &&
    !/manokwari/i.test(input.warehouseLocation)
  ) {
    return { status: "Sudah Diterima di Gudang", arrivedAtDestination: false, pickedUp: false };
  }

  return { status: "Dalam Perjalanan", arrivedAtDestination: false, pickedUp: false };
}

export function toPublicTrackingResult(pkg: NormalizedPackage): PublicTrackingResult {
  const arrivedAtDestination =
    pkg.arrivedAtDestination ||
    pkg.pickedUp ||
    pkg.status === "Tiba di Manokwari" ||
    pkg.status === "Belum Diambil" ||
    pkg.status === "Sudah Diambil";

  const publicStatus = pkg.pickedUp
    ? "Sudah Diambil"
    : arrivedAtDestination
      ? "Bisa Diambil"
      : "Dalam Perjalanan";

  return {
    resi: pkg.resi,
    customerName: arrivedAtDestination ? pkg.customerName || null : null,
    packageNumber: pkg.packageNumber,
    packageDate: pkg.warehouseArrivedAt,
    lastUpdated: pkg.lastUpdated,
    serviceType: pkg.serviceType || null,
    route: pkg.route,
    lastLocation: arrivedAtDestination
      ? "Manokwari"
      : "Gudang Jastip / Dalam Perjalanan ke Manokwari",
    realWeight: arrivedAtDestination ? (pkg.realWeight ?? pkg.weight) : null,
    volumeWeight: arrivedAtDestination ? pkg.volumeWeight : null,
    billableWeight: arrivedAtDestination ? (pkg.billableWeight ?? pkg.weight) : null,
    totalShipping: arrivedAtDestination ? pkg.price : null,
    arrivedAtDestination,
    pickedUp: pkg.pickedUp,
    status: publicStatus,
  };
}

function inferWarehouseFromServiceOrRoute(
  serviceType: string | null,
  route: string | null,
  lastLocation: string | null,
  arrivedAtDestination: boolean,
): string {
  if (arrivedAtDestination) return "Manokwari";
  const text = `${lastLocation ?? ""} ${route ?? ""} ${serviceType ?? ""}`.toLowerCase();
  if (text.includes("surabaya")) return "Surabaya";
  if (text.includes("makassar")) return "Makassar";
  if (text.includes("jakarta")) return "Jakarta";
  return lastLocation?.trim() || "Gudang Jastip";
}

export function normalizePostgresPackageRow(
  row: PublicPackageRow,
  services: readonly Pick<AppCMSData["services"][number], "name" | "route">[],
  syncedAt = new Date().toISOString(),
): NormalizedPackage {
  const arrived = Boolean(row.arrived_at_destination || row.all_picked_up);
  const resolved = resolvePackageStatus({
    pickedUp: row.all_picked_up,
    arrivedAtDestination: arrived,
    warehouseLocation: row.last_location,
    hasWarehouseDate: Boolean(row.package_date),
  });
  const route =
    row.route ?? (row.service_type ? resolveServiceRoute(row.service_type, services) : null);
  const warehouseLocation = inferWarehouseFromServiceOrRoute(
    row.service_type,
    route,
    row.last_location,
    resolved.arrivedAtDestination,
  );
  const weight = row.billable_weight || row.real_weight || row.volume_weight || null;

  return {
    id: `pg:${row.resi.toUpperCase()}:${row.customer_name.toLowerCase()}`,
    resi: row.resi,
    customerName: row.customer_name,
    packageNumber: row.package_number,
    serviceType: row.service_type || "Paket",
    route,
    warehouseLocation,
    warehouseArrivedAt: normalizeDateIso(row.package_date) ?? row.package_date,
    lastUpdated: normalizeDateIso(row.last_updated) ?? row.last_updated,
    status: resolved.status,
    arrivedAtDestination: resolved.arrivedAtDestination,
    pickedUp: resolved.pickedUp,
    weight,
    realWeight: row.real_weight,
    volumeWeight: row.volume_weight,
    billableWeight: row.billable_weight,
    price: row.total_shipping,
    notes: row.package_number ? `No. Paket: ${row.package_number}` : null,
    sourceId: "postgres-tracking",
    sourceName: "Database Gudang Manokwari (PostgreSQL)",
    sourceType: "postgres_tracking",
    syncedAt,
  };
}

type ColumnIndexes = {
  resi: number;
  customerName: number;
  serviceType: number;
  warehouseLocation: number;
  warehouseArrivedAt: number;
  status: number;
  weight: number;
  price: number;
  notes: number;
};

function matchesAny(header: string, aliases: string[]): boolean {
  return aliases.some((alias) => header === alias || header.includes(alias));
}

function findMappedColumnIndex(
  normalizedHeaders: string[],
  customName: string | undefined,
  defaultAliases: string[],
  exactOnlyAliases: string[] = [],
): number {
  if (customName?.trim()) {
    const normalizedCustom = normalizeHeaderName(customName);
    const exact = normalizedHeaders.findIndex((h) => h === normalizedCustom);
    if (exact >= 0) return exact;
    const partial = normalizedHeaders.findIndex((h) => h.includes(normalizedCustom));
    if (partial >= 0) return partial;
  }

  for (const alias of exactOnlyAliases) {
    const idx = normalizedHeaders.findIndex((h) => h === alias);
    if (idx >= 0) return idx;
  }
  return normalizedHeaders.findIndex((h) => matchesAny(h, defaultAliases));
}

export function detectColumnIndexes(
  headerRow: string[],
  mapping: DataSourceColumnMapping = {},
): ColumnIndexes {
  const normalized = headerRow.map(normalizeHeaderName);
  return {
    resi: findMappedColumnIndex(
      normalized,
      mapping.resi,
      ["resi", "trackingnumber", "barcode", "kodebarcode"],
      ["noresi", "nomorresi", "awb", "nomorawb", "nopaket", "koderesi"],
    ),
    customerName: findMappedColumnIndex(
      normalized,
      mapping.customerName,
      ["namakonsumen", "namapelanggan", "namapenerima", "customername", "penerima", "pemesan"],
      ["nama", "customer", "namalengkap"],
    ),
    serviceType: findMappedColumnIndex(
      normalized,
      mapping.serviceType,
      ["jenisjastip", "jenislayanan", "servicetype", "tipejastip"],
      ["layanan", "service", "jenis"],
    ),
    warehouseLocation: findMappedColumnIndex(
      normalized,
      mapping.warehouseLocation,
      ["lokasigudang", "gudang", "lastlocation", "asal", "origin"],
      ["lokasi", "kota"],
    ),
    warehouseArrivedAt: findMappedColumnIndex(
      normalized,
      mapping.warehouseArrivedAt,
      ["tanggaltiba", "tanggalterima", "tanggalmasuk", "receivedat", "packagedate"],
      ["tanggal", "tgl", "date"],
    ),
    status: findMappedColumnIndex(
      normalized,
      mapping.status,
      ["statuspaket", "statuspengambilan", "statusverifikasi", "statuskedatangan"],
      ["status"],
    ),
    weight: findMappedColumnIndex(
      normalized,
      mapping.weight,
      ["beratreal", "beratdigunakan", "berataktual", "weight"],
      ["berat", "kg"],
    ),
    price: findMappedColumnIndex(
      normalized,
      mapping.price,
      ["totalongkir", "biayapengiriman", "totalshipping", "nominal"],
      ["ongkir", "harga", "tarif", "total", "price"],
    ),
    notes: findMappedColumnIndex(
      normalized,
      mapping.notes,
      ["keterangan", "catatan", "informasitambahan"],
      ["notes", "note", "info"],
    ),
  };
}

export function parseCsvIntoNormalizedPackages(
  csvText: string,
  source: Pick<
    StoredDataSource,
    | "id"
    | "name"
    | "sourceType"
    | "serviceType"
    | "warehouseLocation"
    | "columnMapping"
    | "syncStartDate"
  >,
  effectiveSyncStartDate: string | null,
  syncedAt = new Date().toISOString(),
): {
  headers: string[];
  packages: NormalizedPackage[];
  summary: DataSourceSyncSummary;
} {
  const rows = parseCsvRows(csvText);
  let headerRowIndex = -1;
  let indexes: ColumnIndexes | null = null;

  for (let i = 0; i < Math.min(rows.length, 50); i += 1) {
    const candidate = rows[i] ?? [];
    const detected = detectColumnIndexes(candidate, source.columnMapping);
    if (detected.resi >= 0) {
      headerRowIndex = i;
      indexes = detected;
      break;
    }
  }

  if (headerRowIndex < 0 || !indexes) {
    return {
      headers: rows[0] ?? [],
      packages: [],
      summary: {
        rowsRead: rows.length,
        rowsValid: 0,
        rowsSkipped: rows.length,
        rowsSkippedBeforeStartDate: 0,
        rowsError: 1,
        syncedAt,
        message: "Kolom Nomor Resi / Barcode tidak ditemukan di 50 baris pertama.",
      },
    };
  }

  const headers = (rows[headerRowIndex] ?? []).map((h) => h.trim()).filter(Boolean);
  const packages: NormalizedPackage[] = [];
  let rowsRead = 0;
  let rowsSkipped = 0;
  let rowsSkippedBeforeStartDate = 0;

  for (let i = headerRowIndex + 1; i < rows.length; i += 1) {
    const row = rows[i] ?? [];
    if (row.every((cell) => !cell.trim())) continue;
    rowsRead += 1;

    // Support repeating section headers inside Google Sheets
    const maybeHeader = detectColumnIndexes(row, source.columnMapping);
    if (
      maybeHeader.resi >= 0 &&
      normalizeHeaderName(row[maybeHeader.resi] ?? "").includes("resi")
    ) {
      indexes = maybeHeader;
      rowsSkipped += 1;
      continue;
    }

    const resi = (row[indexes.resi] ?? "").trim().toUpperCase();
    if (!resi) {
      rowsSkipped += 1;
      continue;
    }

    const rawDate =
      indexes.warehouseArrivedAt >= 0 ? (row[indexes.warehouseArrivedAt] ?? "").trim() : "";
    const effectiveStart = source.syncStartDate || effectiveSyncStartDate;
    if (!isOnOrAfterSyncStartDate(rawDate, effectiveStart)) {
      rowsSkippedBeforeStartDate += 1;
      rowsSkipped += 1;
      continue;
    }

    const customerName = indexes.customerName >= 0 ? (row[indexes.customerName] ?? "").trim() : "";
    const serviceType =
      (indexes.serviceType >= 0 ? (row[indexes.serviceType] ?? "").trim() : "") ||
      source.serviceType ||
      "Paket";
    const warehouseLocation =
      (indexes.warehouseLocation >= 0 ? (row[indexes.warehouseLocation] ?? "").trim() : "") ||
      source.warehouseLocation ||
      "Gudang Jastip";
    const rawStatus = indexes.status >= 0 ? (row[indexes.status] ?? "").trim() : "";
    const weightRaw = indexes.weight >= 0 ? (row[indexes.weight] ?? "").trim() : "";
    const priceRaw = indexes.price >= 0 ? (row[indexes.price] ?? "").trim() : "";
    const notesRaw = indexes.notes >= 0 ? (row[indexes.notes] ?? "").trim() : "";
    const normalizedDate = normalizeDateIso(rawDate) ?? (rawDate || null);

    const statusResolved = resolvePackageStatus({
      rawStatus: rawStatus || "Sudah Diterima di Gudang",
      warehouseLocation,
      hasWarehouseDate: Boolean(normalizedDate),
    });

    packages.push({
      id: `${source.id}:${resi}:${i}`,
      resi,
      customerName,
      packageNumber: null,
      serviceType,
      route: `${warehouseLocation} → Manokwari`,
      warehouseLocation,
      warehouseArrivedAt: normalizedDate,
      lastUpdated: normalizedDate ?? syncedAt.slice(0, 10),
      status: statusResolved.status,
      arrivedAtDestination: statusResolved.arrivedAtDestination,
      pickedUp: statusResolved.pickedUp,
      weight: weightRaw || null,
      realWeight: weightRaw || null,
      volumeWeight: null,
      billableWeight: weightRaw || null,
      price: priceRaw || null,
      notes: notesRaw || null,
      sourceId: source.id,
      sourceName: source.name,
      sourceType: source.sourceType,
      syncedAt,
    });
  }

  return {
    headers,
    packages,
    summary: {
      rowsRead,
      rowsValid: packages.length,
      rowsSkipped,
      rowsSkippedBeforeStartDate,
      rowsError: 0,
      syncedAt,
    },
  };
}

function buildCsvExportUrl(source: StoredDataSource): string {
  const validation = validateGoogleDataSourceUrl(source.sourceUrl);
  if (!validation.valid) {
    throw new Error(validation.error);
  }

  if (source.sourceType === "google_drive") {
    const fileId = source.spreadsheetId || validation.spreadsheetId;
    if (!fileId) {
      throw new Error("ID file Google Drive tidak dapat diekstrak dari URL.");
    }
    return `https://drive.google.com/uc?export=download&id=${encodeURIComponent(fileId)}`;
  }

  const spreadsheetId = source.spreadsheetId || validation.spreadsheetId;
  const gid = source.sheetGid || validation.sheetGid || "0";

  if (spreadsheetId) {
    const exportUrl = new URL(
      `https://docs.google.com/spreadsheets/d/${encodeURIComponent(spreadsheetId)}/export`,
    );
    exportUrl.searchParams.set("format", "csv");
    exportUrl.searchParams.set("gid", gid);
    return exportUrl.toString();
  }

  return validation.normalizedUrl;
}

async function fetchSourceCsvText(source: StoredDataSource): Promise<string> {
  const validation = validateGoogleDataSourceUrl(source.sourceUrl);
  if (!validation.valid) {
    throw new Error(validation.error);
  }

  if (source.sourceType === "apps_script") {
    const token = decryptSecret(source.encryptedToken);
    if (!token) {
      throw new Error(
        "Token Apps Script belum diisi untuk sumber ini. Tambahkan token pada pengaturan sumber data.",
      );
    }
    const response = await fetch(validation.normalizedUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "export", token }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) {
      throw new Error(`Endpoint Apps Script merespons HTTP ${response.status}.`);
    }
    const payload = (await response.json()) as { ok?: boolean; csv?: string; error?: string };
    if (!payload.ok || typeof payload.csv !== "string") {
      throw new Error(payload.error || "Apps Script tidak mengembalikan data CSV yang valid.");
    }
    return payload.csv;
  }

  const targetUrl = buildCsvExportUrl(source);
  const response = await fetch(targetUrl, { signal: AbortSignal.timeout(15_000) });
  if (!response.ok) {
    throw new Error(
      `Gagal mengakses sumber data (HTTP ${response.status}). Pastikan akses link Google Sheet disetel ke "Siapa saja yang memiliki link dapat melihat".`,
    );
  }
  const text = await response.text();
  if (/^\s*<(?:!doctype|html)/i.test(text)) {
    throw new Error(
      "Google mengembalikan halaman login HTML, bukan data CSV. Pastikan link telah dibagikan untuk publik (Viewer).",
    );
  }
  return text;
}

export async function testDataSourceConnection(sourceId: string): Promise<DataSourceTestResult> {
  const source = await getDataSourceInternalById(sourceId);
  if (!source) {
    return {
      ok: false,
      message: "Sumber data tidak ditemukan.",
      rowCount: 0,
      detectedHeaders: [],
      missingColumns: [],
      sampleRows: [],
    };
  }

  const validation = validateGoogleDataSourceUrl(source.sourceUrl);
  if (!validation.valid) {
    return {
      ok: false,
      message: validation.error,
      rowCount: 0,
      detectedHeaders: [],
      missingColumns: [],
      sampleRows: [],
    };
  }

  try {
    const csv = await fetchSourceCsvText(source);
    const parsed = parseCsvIntoNormalizedPackages(csv, source, null);
    const missingColumns: string[] = [];
    if (
      !parsed.headers.some(
        (h) =>
          normalizeHeaderName(h).includes("resi") || normalizeHeaderName(h).includes("barcode"),
      )
    ) {
      missingColumns.push("Nomor Resi / Barcode");
    }
    if (!parsed.headers.some((h) => normalizeHeaderName(h).includes("nama"))) {
      missingColumns.push("Nama Pelanggan");
    }

    if (parsed.summary.rowsError > 0) {
      return {
        ok: false,
        message: parsed.summary.message || "Header kolom wajib tidak ditemukan.",
        rowCount: parsed.summary.rowsRead,
        detectedHeaders: parsed.headers,
        missingColumns,
        sampleRows: [],
      };
    }

    return {
      ok: true,
      message: `Koneksi berhasil! Terbaca ${parsed.summary.rowsValid} baris valid dari total ${parsed.summary.rowsRead} baris.`,
      rowCount: parsed.summary.rowsValid,
      detectedHeaders: parsed.headers,
      missingColumns,
      sampleRows: parsed.packages.slice(0, 5).map((pkg) => ({
        resi: pkg.resi,
        customerName: pkg.customerName || "-",
        date: pkg.warehouseArrivedAt,
        status: pkg.status,
      })),
    };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      message: msg,
      rowCount: 0,
      detectedHeaders: [],
      missingColumns: [],
      sampleRows: [],
    };
  }
}

export async function syncDataSourceById(sourceId: string): Promise<{
  ok: boolean;
  summary: DataSourceSyncSummary;
}> {
  const source = await getDataSourceInternalById(sourceId);
  const now = new Date().toISOString();
  if (!source) {
    return {
      ok: false,
      summary: {
        rowsRead: 0,
        rowsValid: 0,
        rowsSkipped: 0,
        rowsSkippedBeforeStartDate: 0,
        rowsError: 1,
        syncedAt: now,
        message: "Sumber data tidak ditemukan.",
      },
    };
  }

  const settings = await getOperationalSettings();
  try {
    const csv = await fetchSourceCsvText(source);
    const parsed = parseCsvIntoNormalizedPackages(csv, source, settings.syncStartDate, now);

    if (parsed.summary.rowsError === 0) {
      await replacePackagesForSource(source.id, parsed.packages);
      await updateDataSourceSyncResult(source.id, parsed.summary, now);
      await saveOperationalSettings({ lastGlobalSyncAt: now }, "system-sync");
      return {
        ok: true,
        summary: {
          ...parsed.summary,
          message: `Sinkronisasi selesai: ${parsed.summary.rowsValid} paket disimpan, ${parsed.summary.rowsSkippedBeforeStartDate} dilewati (sebelum tanggal mulai sinkronisasi).`,
        },
      };
    }

    await updateDataSourceSyncResult(source.id, parsed.summary, now);
    return { ok: false, summary: parsed.summary };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    const summary: DataSourceSyncSummary = {
      rowsRead: 0,
      rowsValid: 0,
      rowsSkipped: 0,
      rowsSkippedBeforeStartDate: 0,
      rowsError: 1,
      syncedAt: now,
      message: msg,
    };
    await updateDataSourceSyncResult(source.id, summary, now);
    return { ok: false, summary };
  }
}

async function queryPostgresNormalizedPackages(
  filter: "name" | "resi",
  value: string,
  queryOverride?: PublicPackageQuery,
): Promise<NormalizedPackage[]> {
  try {
    const rows = await queryPublicPackages(filter, value, queryOverride);
    const cms = await getCMSData();
    const now = new Date().toISOString();
    return rows.map((row) => normalizePostgresPackageRow(row, cms.services, now));
  } catch {
    return [];
  }
}

export async function searchPackagesForAdmin(
  resiQuery: string,
  options: { includeAllHistory?: boolean } = {},
): Promise<AdminPackageSearchResult> {
  const trimmed = resiQuery.trim().toUpperCase();
  const settings = await getOperationalSettings();
  const includeAllHistory = Boolean(options.includeAllHistory);

  if (!trimmed) {
    return {
      results: [],
      isAmbiguous: false,
      distinctCustomers: [],
      windowMonths: settings.searchWindowMonths,
      includeAllHistory,
      excludedByWindowCount: 0,
      lastSyncedAt: settings.lastGlobalSyncAt,
    };
  }

  const [pgPackages, cachedPackages] = await Promise.all([
    queryPostgresNormalizedPackages("resi", trimmed),
    listCachedPackages(),
  ]);

  const matchingCache = cachedPackages.filter((pkg) => pkg.resi.trim().toUpperCase() === trimmed);

  // Merge Postgres + synced cache without silently dropping different customer/source records
  const mergedMap = new Map<string, NormalizedPackage>();
  for (const pkg of pgPackages) {
    const key = `${pkg.resi.toUpperCase()}::${pkg.customerName.trim().toLowerCase()}`;
    mergedMap.set(key, pkg);
  }
  for (const pkg of matchingCache) {
    const key = `${pkg.resi.toUpperCase()}::${pkg.customerName.trim().toLowerCase()}`;
    if (!mergedMap.has(key)) {
      mergedMap.set(key, pkg);
    }
  }

  // Secondary live fallback check against legacy Google Sheet if nothing found yet
  if (mergedMap.size === 0) {
    try {
      const inSheet = await isResiInGoogleSheet(trimmed);
      if (inSheet) {
        const now = new Date().toISOString();
        mergedMap.set(`${trimmed}::legacy`, {
          id: `legacy:${trimmed}`,
          resi: trimmed,
          customerName: "-",
          packageNumber: null,
          serviceType: "Jastip",
          route: "Gudang Jastip → Manokwari",
          warehouseLocation: "Gudang Jastip",
          warehouseArrivedAt: null,
          lastUpdated: now.slice(0, 10),
          status: "Dalam Perjalanan",
          arrivedAtDestination: false,
          pickedUp: false,
          weight: null,
          realWeight: null,
          volumeWeight: null,
          billableWeight: null,
          price: null,
          notes: "Terdaftar di Google Sheet tracking aktif",
          sourceId: "legacy-sheet",
          sourceName: "Google Sheet Tracking",
          sourceType: "legacy_sheet",
          syncedAt: now,
        });
      }
    } catch {
      // Ignore secondary sheet outage on admin lookup
    }
  }

  const allMatches = Array.from(mergedMap.values());
  const filteredMatches = includeAllHistory
    ? allMatches
    : allMatches.filter((pkg) =>
        isWithinSearchWindow(
          pkg.warehouseArrivedAt ?? pkg.lastUpdated,
          settings.searchWindowMonths,
        ),
      );
  const excludedByWindowCount = Math.max(0, allMatches.length - filteredMatches.length);
  const distinctCustomers = Array.from(
    new Set(filteredMatches.map((p) => p.customerName).filter(Boolean)),
  );

  return {
    results: filteredMatches,
    isAmbiguous: filteredMatches.length > 1 || distinctCustomers.length > 1,
    distinctCustomers,
    windowMonths: settings.searchWindowMonths,
    includeAllHistory,
    excludedByWindowCount,
    lastSyncedAt: settings.lastGlobalSyncAt,
  };
}

export async function filterPackagesForAdmin(
  query: AdminPackageFilterQuery,
): Promise<AdminPackageFilterResult> {
  const settings = await getOperationalSettings();
  const cached = await listCachedPackages();
  const includeAllHistory = Boolean(query.includeAllHistory || query.from || query.to);

  const availableServices = Array.from(
    new Set(cached.map((p) => p.serviceType).filter(Boolean)),
  ).sort();
  const availableWarehouses = Array.from(
    new Set(cached.map((p) => p.warehouseLocation).filter(Boolean)),
  ).sort();

  const windowFiltered = includeAllHistory
    ? cached
    : cached.filter((pkg) =>
        isWithinSearchWindow(
          pkg.warehouseArrivedAt ?? pkg.lastUpdated,
          settings.searchWindowMonths,
        ),
      );
  const excludedByWindowCount = Math.max(0, cached.length - windowFiltered.length);

  const fromIso = normalizeDateIso(query.from);
  const toIso = normalizeDateIso(query.to);
  const serviceLower = query.service?.trim().toLowerCase() ?? "";
  const warehouseLower = query.warehouse?.trim().toLowerCase() ?? "";
  const statusLower = query.status?.trim().toLowerCase() ?? "";
  const searchLower = query.search?.trim().toLowerCase() ?? "";

  const filtered = windowFiltered.filter((pkg) => {
    if (
      serviceLower &&
      serviceLower !== "all" &&
      !pkg.serviceType.toLowerCase().includes(serviceLower)
    ) {
      return false;
    }
    if (
      warehouseLower &&
      warehouseLower !== "all" &&
      pkg.warehouseLocation.toLowerCase() !== warehouseLower
    ) {
      return false;
    }
    if (statusLower && statusLower !== "all" && pkg.status.toLowerCase() !== statusLower) {
      return false;
    }
    if (fromIso || toIso) {
      const pkgDate = normalizeDateIso(pkg.warehouseArrivedAt ?? pkg.lastUpdated);
      if (!pkgDate) return false;
      if (fromIso && pkgDate < fromIso) return false;
      if (toIso && pkgDate > toIso) return false;
    }
    if (searchLower) {
      const hay =
        `${pkg.resi} ${pkg.customerName} ${pkg.serviceType} ${pkg.notes ?? ""}`.toLowerCase();
      if (!hay.includes(searchLower)) return false;
    }
    return true;
  });

  filtered.sort((a, b) => {
    const dateA = a.warehouseArrivedAt ?? a.lastUpdated ?? "";
    const dateB = b.warehouseArrivedAt ?? b.lastUpdated ?? "";
    return dateB.localeCompare(dateA);
  });

  return {
    packages: filtered,
    total: filtered.length,
    windowMonths: settings.searchWindowMonths,
    includeAllHistory,
    excludedByWindowCount,
    lastSyncedAt: settings.lastGlobalSyncAt,
    availableServices,
    availableWarehouses,
  };
}

export async function unifiedPublicSearchByName(
  name: string,
  queryOverride?: PublicPackageQuery,
  sheetNameLookup: (value: string) => Promise<string[]> = findResisByCustomerNameInGoogleSheet,
): Promise<PublicTrackingResult[]> {
  if (!name.trim()) return [];
  const settings = await getOperationalSettings();
  const cms = await getCMSData();
  const normalizedTargetName = name.trim().replace(/\s+/g, " ").toLowerCase();

  let databaseRows: PublicPackageRow[] = [];
  let dbError: unknown = null;
  try {
    databaseRows = await queryPublicPackages("name", name, queryOverride);
  } catch (err) {
    dbError = err;
  }

  const now = new Date().toISOString();
  const dbPackages = databaseRows
    .map((row) => normalizePostgresPackageRow(row, cms.services, now))
    .filter(
      (pkg) =>
        !settings.applySearchWindowToPublic ||
        isWithinSearchWindow(
          pkg.warehouseArrivedAt ?? pkg.lastUpdated,
          settings.searchWindowMonths,
        ),
    );

  const databaseResults = dbPackages.map(toPublicTrackingResult);
  const knownResis = new Set(databaseResults.map((result) => result.resi.trim().toUpperCase()));

  // Include synced active cache packages matching exact customer name (only when no queryOverride test mock is supplied)
  const cacheResults: PublicTrackingResult[] = [];
  if (!queryOverride) {
    const cached = await listCachedPackages();
    for (const pkg of cached) {
      if (
        pkg.customerName.trim().replace(/\s+/g, " ").toLowerCase() === normalizedTargetName &&
        !knownResis.has(pkg.resi.trim().toUpperCase())
      ) {
        if (
          settings.applySearchWindowToPublic &&
          !isWithinSearchWindow(
            pkg.warehouseArrivedAt ?? pkg.lastUpdated,
            settings.searchWindowMonths,
          )
        ) {
          continue;
        }
        knownResis.add(pkg.resi.trim().toUpperCase());
        cacheResults.push(toPublicTrackingResult(pkg));
      }
    }
  }

  const sheetResis = await sheetNameLookup(name);
  const sheetResults = sheetResis
    .filter((resi) => !knownResis.has(resi.trim().toUpperCase()))
    .map((resi): PublicTrackingResult => ({
      resi,
      customerName: null,
      packageNumber: null,
      packageDate: null,
      lastUpdated: null,
      serviceType: null,
      route: null,
      lastLocation: "Gudang Jastip / Dalam Perjalanan ke Manokwari",
      realWeight: null,
      volumeWeight: null,
      billableWeight: null,
      totalShipping: null,
      arrivedAtDestination: false,
      pickedUp: false,
      status: "Dalam Perjalanan",
    }));

  if (dbError && cacheResults.length === 0 && sheetResults.length === 0) {
    throw dbError;
  }

  return [...databaseResults, ...cacheResults, ...sheetResults];
}

export async function unifiedPublicSearchByResi(
  resi: string,
  queryOverride?: PublicPackageQuery,
  sheetLookupOverride: (value: string) => Promise<boolean> = isResiInGoogleSheet,
): Promise<PublicTrackingResult | null> {
  if (!resi.trim()) return null;
  const settings = await getOperationalSettings();
  const cms = await getCMSData();
  const normalizedResi = resi.trim().toUpperCase();

  let rows: PublicPackageRow[] = [];
  let dbError: unknown = null;
  try {
    rows = await queryPublicPackages("resi", resi, queryOverride);
  } catch (err) {
    dbError = err;
  }

  if (rows.length === 1) {
    const pkg = normalizePostgresPackageRow(rows[0]!, cms.services);
    if (
      settings.applySearchWindowToPublic &&
      !isWithinSearchWindow(pkg.warehouseArrivedAt ?? pkg.lastUpdated, settings.searchWindowMonths)
    ) {
      return null;
    }
    return toPublicTrackingResult(pkg);
  }

  // Keep privacy invariant: never expose ambiguous multi-customer resi to public
  if (rows.length > 1) return null;

  // Check synced active cache (only when not running mocked queryOverride unit tests)
  if (!queryOverride) {
    const cached = (await listCachedPackages()).filter(
      (pkg) => pkg.resi.trim().toUpperCase() === normalizedResi,
    );
    const distinctCustomers = new Set(
      cached.map((p) => p.customerName.trim().toLowerCase()).filter(Boolean),
    );
    if (cached.length >= 1 && distinctCustomers.size <= 1) {
      const pkg = cached[0]!;
      if (
        !settings.applySearchWindowToPublic ||
        isWithinSearchWindow(pkg.warehouseArrivedAt ?? pkg.lastUpdated, settings.searchWindowMonths)
      ) {
        return toPublicTrackingResult(pkg);
      }
      return null;
    }
  }

  const foundInSheet = await sheetLookupOverride(resi);
  if (!foundInSheet) {
    if (dbError) throw dbError;
    return null;
  }

  return {
    resi: resi.trim(),
    customerName: null,
    packageNumber: null,
    packageDate: null,
    lastUpdated: null,
    serviceType: null,
    route: null,
    lastLocation: "Gudang Jastip / Dalam Perjalanan ke Manokwari",
    realWeight: null,
    volumeWeight: null,
    billableWeight: null,
    totalShipping: null,
    arrivedAtDestination: false,
    pickedUp: false,
    status: "Dalam Perjalanan",
  };
}

export async function getDataSourceSummaryStats() {
  const [sources, settings, cached] = await Promise.all([
    listStoredDataSources(false),
    getOperationalSettings(),
    listCachedPackages(),
  ]);
  return {
    activeSourcesCount: sources.filter((s) => s.isActive).length,
    totalSourcesCount: sources.length,
    cachedPackagesCount: cached.length,
    lastGlobalSyncAt: settings.lastGlobalSyncAt,
  };
}
