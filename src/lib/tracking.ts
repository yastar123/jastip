// Tracking & operational package types shared across client and server.
export type TrackingEvent = {
  time: string;
  place: string;
  note: string;
};

export type Shipment = {
  resi: string;
  name: string;
  service: string;
  route: string;
  weight: string;
  price: number;
  status: string;
  stage: "diterima" | "perjalanan" | "tiba";
  updated: string;
  timeline: TrackingEvent[];
};

export type PublicTrackingResult = {
  resi: string;
  customerName: string | null;
  packageNumber: string | null;
  packageDate: string | null;
  lastUpdated: string | null;
  serviceType: string | null;
  route: string | null;
  lastLocation: string | null;
  realWeight: string | null;
  volumeWeight: string | null;
  billableWeight: string | null;
  totalShipping: string | null;
  arrivedAtDestination: boolean;
  pickedUp: boolean;
  status: string;
};

export type AdminPackageStatus =
  | "Sudah Diterima di Gudang"
  | "Dalam Perjalanan"
  | "Tiba di Manokwari"
  | "Sudah Diambil"
  | "Belum Diambil";

export type WarehouseLocation = "Jakarta" | "Surabaya" | "Makassar" | "Manokwari" | string;

export type NormalizedPackage = {
  id: string;
  resi: string;
  customerName: string;
  packageNumber: string | null;
  serviceType: string;
  route: string | null;
  warehouseLocation: WarehouseLocation;
  warehouseArrivedAt: string | null;
  lastUpdated: string | null;
  status: AdminPackageStatus;
  arrivedAtDestination: boolean;
  pickedUp: boolean;
  weight: string | null;
  realWeight: string | null;
  volumeWeight: string | null;
  billableWeight: string | null;
  price: string | null;
  notes: string | null;
  sourceId: string;
  sourceName: string;
  sourceType: DataSourceType | "postgres_tracking" | "legacy_sheet";
  syncedAt: string;
};

export type DataSourceType =
  "google_sheets_csv" | "google_sheets_api" | "apps_script" | "google_drive";

export type WeightUnit = "gram" | "kg" | "auto";

export type DataSourceColumnMapping = {
  resi?: string;
  customerName?: string;
  serviceType?: string;
  warehouseLocation?: string;
  warehouseArrivedAt?: string;
  status?: string;
  weight?: string;
  price?: string;
  notes?: string;
};

export type DataSourceSyncSummary = {
  rowsRead: number;
  rowsValid: number;
  rowsSkipped: number;
  rowsSkippedBeforeStartDate: number;
  rowsError: number;
  syncedAt: string;
  message?: string;
};

export type DataSourceRecord = {
  id: string;
  name: string;
  serviceType: string;
  warehouseLocation: WarehouseLocation;
  sourceType: DataSourceType;
  weightUnit: WeightUnit;
  sourceUrl: string;
  spreadsheetId: string;
  sheetGid: string;
  columnMapping: DataSourceColumnMapping;
  notes: string;
  hasSecretToken: boolean;
  maskedSecretToken: string | null;
  syncStartDate: string | null;
  isActive: boolean;
  isArchived: boolean;
  lastSyncedAt: string | null;
  lastSyncSummary: DataSourceSyncSummary | null;
  createdAt: string;
  updatedAt: string;
};

export type AppOperationalSettings = {
  syncStartDate: string;
  searchWindowMonths: number;
  applySearchWindowToPublic: boolean;
  lastGlobalSyncAt: string | null;
  updatedBy: string | null;
  updatedAt: string;
};

export type AuditLogEntry = {
  id: string;
  createdAt: string;
  actorEmail: string;
  actorRole: "OWNER" | "ADMIN";
  action: string;
  target: string;
  beforeValue: Record<string, unknown> | null;
  afterValue: Record<string, unknown> | null;
  ipAddress: string | null;
};

export type PdfColumnKey =
  | "customerName"
  | "resi"
  | "warehouseArrivedAt"
  | "serviceType"
  | "weight"
  | "status"
  | "warehouseLocation"
  | "notes"
  | "price";

export const PUBLIC_PDF_COLUMNS: Array<{ key: Exclude<PdfColumnKey, "price">; label: string }> = [
  { key: "customerName", label: "Nama Pelanggan" },
  { key: "resi", label: "Nomor Resi" },
  { key: "warehouseArrivedAt", label: "Tanggal Tiba di Gudang" },
  { key: "serviceType", label: "Jenis Layanan" },
  { key: "weight", label: "Berat Paket" },
  { key: "status", label: "Status Paket" },
  { key: "warehouseLocation", label: "Lokasi Gudang" },
  { key: "notes", label: "Informasi Tambahan" },
];

export const INTERNAL_PDF_COLUMNS: Array<{ key: Extract<PdfColumnKey, "price">; label: string }> = [
  { key: "price", label: "Nominal Ongkir / Pembayaran (Internal)" },
];

export const DEFAULT_PDF_COLUMN_KEYS: PdfColumnKey[] = [
  "customerName",
  "resi",
  "warehouseArrivedAt",
  "serviceType",
  "weight",
  "status",
  "warehouseLocation",
];
