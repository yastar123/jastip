import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type pg from "pg";
import {
  type AppOperationalSettings,
  type AuditLogEntry,
  type DataSourceColumnMapping,
  type DataSourceRecord,
  type DataSourceSyncSummary,
  type DataSourceType,
  type WeightUnit,
  type NormalizedPackage,
} from "../lib/tracking";
import { encryptSecret, maskSecret, sanitizeAuditPayload } from "./security";

export interface StoredDataSource extends DataSourceRecord {
  encryptedToken: string | null;
}

export interface StoredAdminUser {
  email: string;
  name: string;
  role: "OWNER" | "ADMIN";
  passwordHash: string;
  isActive: boolean;
  createdAt: string;
}

interface OpsFileStore {
  settings: AppOperationalSettings;
  dataSources: StoredDataSource[];
  packageCache: NormalizedPackage[];
  auditLogs: AuditLogEntry[];
  adminUsers: StoredAdminUser[];
}

const DATA_DIR = path.resolve(process.cwd(), "data");
const OPS_FILE = path.join(DATA_DIR, "ops-store.json");
const PACKAGE_CACHE_BATCH_SIZE = 500;

function createDefaultSettings(): AppOperationalSettings {
  return {
    syncStartDate: "2026-09-01",
    searchWindowMonths: 2,
    applySearchWindowToPublic: true,
    lastGlobalSyncAt: null,
    updatedBy: null,
    updatedAt: new Date().toISOString(),
  };
}

function createDefaultDataSources(): StoredDataSource[] {
  const now = new Date().toISOString();
  return [
    {
      id: "gs-pelni-surabaya",
      name: "Jastip Pelni Surabaya (Sheet Utama)",
      serviceType: "Jastip Pelni",
      warehouseLocation: "Surabaya",
      sourceType: "google_sheets_csv",
      weightUnit: "kg",
      sourceUrl:
        "https://docs.google.com/spreadsheets/d/1ItA4AiUPjwZqlFHUFG2l_rcgqwgKaPau/edit?gid=196862560#gid=196862560",
      spreadsheetId: "1ItA4AiUPjwZqlFHUFG2l_rcgqwgKaPau",
      sheetGid: "196862560",
      columnMapping: {
        resi: "Nomor Resi",
        customerName: "Nama Konsumen",
        warehouseArrivedAt: "Tanggal Masuk",
        serviceType: "Jenis Jastip",
        weight: "Berat",
        status: "Status",
        notes: "Keterangan",
      },
      notes: "Sumber data daftar resi kiriman Jastip Pelni dari gudang Surabaya.",
      hasSecretToken: false,
      maskedSecretToken: null,
      encryptedToken: null,
      syncStartDate: null,
      isActive: true,
      isArchived: false,
      lastSyncedAt: null,
      lastSyncSummary: null,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "gs-reguler-jakarta",
      name: "Jastip Jakarta / Reguler",
      serviceType: "Jastip Pesawat",
      warehouseLocation: "Jakarta",
      sourceType: "google_sheets_csv",
      weightUnit: "kg",
      sourceUrl:
        "https://docs.google.com/spreadsheets/d/15PoD1RdeIh-zfXKm7SG8nzctLINGPYe5/edit?gid=2035133146#gid=2035133146",
      spreadsheetId: "15PoD1RdeIh-zfXKm7SG8nzctLINGPYe5",
      sheetGid: "2035133146",
      columnMapping: {
        resi: "Nomor Resi",
        customerName: "Nama Konsumen",
        warehouseArrivedAt: "Tanggal",
        serviceType: "Layanan",
        weight: "Berat",
        status: "Status",
        notes: "Catatan",
      },
      notes: "Sumber data pengiriman dari gudang Jakarta menuju Manokwari.",
      hasSecretToken: false,
      maskedSecretToken: null,
      encryptedToken: null,
      syncStartDate: null,
      isActive: true,
      isArchived: false,
      lastSyncedAt: null,
      lastSyncSummary: null,
      createdAt: now,
      updatedAt: now,
    },
  ];
}

function createInitialStore(): OpsFileStore {
  return {
    settings: createDefaultSettings(),
    dataSources: createDefaultDataSources(),
    packageCache: [],
    auditLogs: [],
    adminUsers: [],
  };
}

function ensureDataDir() {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
  } catch (err) {
    console.warn("Could not create data directory for ops store:", err);
  }
}

function loadOpsStore(): OpsFileStore {
  try {
    ensureDataDir();
    if (fs.existsSync(OPS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(OPS_FILE, "utf-8")) as Partial<OpsFileStore>;
      return {
        settings: { ...createDefaultSettings(), ...(parsed.settings ?? {}) },
        dataSources: Array.isArray(parsed.dataSources)
          ? parsed.dataSources.map((source) => ({
              ...source,
              weightUnit: source.weightUnit ?? "kg",
            }))
          : createDefaultDataSources(),
        packageCache: Array.isArray(parsed.packageCache) ? parsed.packageCache : [],
        auditLogs: Array.isArray(parsed.auditLogs) ? parsed.auditLogs : [],
        adminUsers: Array.isArray(parsed.adminUsers) ? parsed.adminUsers : [],
      };
    }
  } catch (err) {
    console.warn("Failed reading ops-store.json, using defaults:", err);
  }
  return createInitialStore();
}

function saveOpsStore(store: OpsFileStore) {
  try {
    ensureDataDir();
    fs.writeFileSync(OPS_FILE, JSON.stringify(store, null, 2), "utf-8");
  } catch (err) {
    console.warn("Failed saving ops-store.json:", err);
  }
}

let inMemoryOpsStore: OpsFileStore = loadOpsStore();
let activePoolResolver: (() => pg.Pool | null) | null = null;
let isOpsPgConnected = false;

export function registerOpsPoolResolver(resolver: () => pg.Pool | null, connected: boolean) {
  activePoolResolver = resolver;
  isOpsPgConnected = connected;
}

export function setOpsPgConnected(connected: boolean) {
  isOpsPgConnected = connected;
}

function getPool(): pg.Pool | null {
  if (!isOpsPgConnected || !activePoolResolver) return null;
  return activePoolResolver();
}

export function toPublicDataSource(source: StoredDataSource): DataSourceRecord {
  const { encryptedToken, ...rest } = source;
  return {
    ...rest,
    weightUnit: rest.weightUnit ?? "kg",
    hasSecretToken: Boolean(encryptedToken || rest.hasSecretToken),
    maskedSecretToken: encryptedToken ? maskSecret(encryptedToken) : rest.maskedSecretToken,
  };
}

export async function ensureOpsSchema(client: pg.PoolClient): Promise<void> {
  await client.query(`
    CREATE TABLE IF NOT EXISTS app_settings (
      id VARCHAR(64) PRIMARY KEY,
      sync_start_date VARCHAR(32) NOT NULL DEFAULT '2026-09-01',
      search_window_months INTEGER NOT NULL DEFAULT 2,
      apply_search_window_to_public BOOLEAN NOT NULL DEFAULT TRUE,
      last_global_sync_at TIMESTAMP NULL,
      updated_by VARCHAR(255) NULL,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS data_sources (
      id VARCHAR(128) PRIMARY KEY,
      name VARCHAR(255) NOT NULL,
      service_type VARCHAR(128) NOT NULL,
      warehouse_location VARCHAR(128) NOT NULL,
      source_type VARCHAR(64) NOT NULL,
      weight_unit VARCHAR(16) NOT NULL DEFAULT 'kg',
      source_url TEXT NOT NULL,
      spreadsheet_id VARCHAR(255) NOT NULL DEFAULT '',
      sheet_gid VARCHAR(64) NOT NULL DEFAULT '',
      column_mapping JSONB NOT NULL DEFAULT '{}'::jsonb,
      notes TEXT NOT NULL DEFAULT '',
      encrypted_token TEXT NULL,
      sync_start_date VARCHAR(32) NULL,
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      is_archived BOOLEAN NOT NULL DEFAULT FALSE,
      last_synced_at TIMESTAMP NULL,
      last_sync_summary JSONB NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    ALTER TABLE data_sources
      ADD COLUMN IF NOT EXISTS weight_unit VARCHAR(16) NOT NULL DEFAULT 'kg';

    CREATE TABLE IF NOT EXISTS package_cache (
      id VARCHAR(255) PRIMARY KEY,
      resi VARCHAR(128) NOT NULL,
      customer_name VARCHAR(255) NOT NULL DEFAULT '',
      service_type VARCHAR(128) NOT NULL DEFAULT 'Paket',
      route VARCHAR(255) NULL,
      warehouse_location VARCHAR(128) NOT NULL DEFAULT 'Gudang Jastip',
      warehouse_arrived_at VARCHAR(64) NULL,
      last_updated VARCHAR(64) NULL,
      status VARCHAR(64) NOT NULL,
      arrived_at_destination BOOLEAN NOT NULL DEFAULT FALSE,
      picked_up BOOLEAN NOT NULL DEFAULT FALSE,
      weight VARCHAR(64) NULL,
      real_weight VARCHAR(64) NULL,
      volume_weight VARCHAR(64) NULL,
      billable_weight VARCHAR(64) NULL,
      price VARCHAR(64) NULL,
      notes TEXT NULL,
      source_id VARCHAR(128) NOT NULL,
      source_name VARCHAR(255) NOT NULL,
      source_type VARCHAR(64) NOT NULL,
      synced_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_package_cache_resi ON package_cache (UPPER(resi));
    CREATE INDEX IF NOT EXISTS idx_package_cache_customer_lower ON package_cache (LOWER(customer_name));
    CREATE INDEX IF NOT EXISTS idx_package_cache_arrived_at ON package_cache (warehouse_arrived_at);
    CREATE INDEX IF NOT EXISTS idx_package_cache_service ON package_cache (service_type);

    CREATE TABLE IF NOT EXISTS audit_logs (
      id VARCHAR(128) PRIMARY KEY,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      actor_email VARCHAR(255) NOT NULL,
      actor_role VARCHAR(32) NOT NULL,
      action VARCHAR(128) NOT NULL,
      target VARCHAR(255) NOT NULL,
      before_value JSONB NULL,
      after_value JSONB NULL,
      ip_address VARCHAR(128) NULL
    );

    CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON audit_logs (created_at DESC);

    CREATE TABLE IF NOT EXISTS admin_users (
      email VARCHAR(255) PRIMARY KEY,
      name VARCHAR(255) NOT NULL,
      role VARCHAR(32) NOT NULL DEFAULT 'ADMIN',
      password_hash TEXT NOT NULL,
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);

  const settingsRes = await client.query("SELECT id FROM app_settings WHERE id = 'main'");
  if (settingsRes.rows.length === 0) {
    const defaults = createDefaultSettings();
    await client.query(
      `INSERT INTO app_settings (id, sync_start_date, search_window_months, apply_search_window_to_public)
       VALUES ('main', $1, $2, $3) ON CONFLICT (id) DO NOTHING`,
      [defaults.syncStartDate, defaults.searchWindowMonths, defaults.applySearchWindowToPublic],
    );
  }

  const sourcesRes = await client.query("SELECT COUNT(*) FROM data_sources");
  if (Number(sourcesRes.rows[0]?.count ?? 0) === 0) {
    for (const source of createDefaultDataSources()) {
      await client.query(
        `INSERT INTO data_sources (
           id, name, service_type, warehouse_location, source_type, source_url,
           spreadsheet_id, sheet_gid, column_mapping, notes, encrypted_token,
           sync_start_date, is_active, is_archived
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
         ON CONFLICT (id) DO NOTHING`,
        [
          source.id,
          source.name,
          source.serviceType,
          source.warehouseLocation,
          source.sourceType,
          source.sourceUrl,
          source.spreadsheetId,
          source.sheetGid,
          JSON.stringify(source.columnMapping),
          source.notes,
          source.encryptedToken,
          source.syncStartDate,
          source.isActive,
          source.isArchived,
        ],
      );
    }
  }
}

export async function getOperationalSettings(): Promise<AppOperationalSettings> {
  const pool = getPool();
  if (pool) {
    try {
      const res = await pool.query("SELECT * FROM app_settings WHERE id = 'main'");
      const row = res.rows[0];
      if (row) {
        return {
          syncStartDate: String(row.sync_start_date ?? "2026-09-01"),
          searchWindowMonths: Number(row.search_window_months ?? 2),
          applySearchWindowToPublic: Boolean(row.apply_search_window_to_public),
          lastGlobalSyncAt: row.last_global_sync_at
            ? new Date(row.last_global_sync_at).toISOString()
            : null,
          updatedBy: row.updated_by ? String(row.updated_by) : null,
          updatedAt: row.updated_at
            ? new Date(row.updated_at).toISOString()
            : new Date().toISOString(),
        };
      }
    } catch (err) {
      console.warn("Failed reading app_settings from PostgreSQL:", err);
    }
  }
  return inMemoryOpsStore.settings;
}

export async function saveOperationalSettings(
  patch: Partial<
    Pick<
      AppOperationalSettings,
      "syncStartDate" | "searchWindowMonths" | "applySearchWindowToPublic" | "lastGlobalSyncAt"
    >
  >,
  actorEmail: string,
): Promise<AppOperationalSettings> {
  const current = await getOperationalSettings();
  const next: AppOperationalSettings = {
    ...current,
    ...patch,
    updatedBy: actorEmail,
    updatedAt: new Date().toISOString(),
  };

  inMemoryOpsStore.settings = next;
  saveOpsStore(inMemoryOpsStore);

  const pool = getPool();
  if (pool) {
    try {
      await pool.query(
        `INSERT INTO app_settings (
           id, sync_start_date, search_window_months, apply_search_window_to_public,
           last_global_sync_at, updated_by, updated_at
         ) VALUES ('main', $1, $2, $3, $4, $5, CURRENT_TIMESTAMP)
         ON CONFLICT (id) DO UPDATE SET
           sync_start_date = $1,
           search_window_months = $2,
           apply_search_window_to_public = $3,
           last_global_sync_at = $4,
           updated_by = $5,
           updated_at = CURRENT_TIMESTAMP`,
        [
          next.syncStartDate,
          next.searchWindowMonths,
          next.applySearchWindowToPublic,
          next.lastGlobalSyncAt,
          actorEmail,
        ],
      );
    } catch (err) {
      console.warn("Failed saving app_settings to PostgreSQL:", err);
    }
  }

  return next;
}

function mapPgDataSource(row: Record<string, unknown>): StoredDataSource {
  const encryptedToken = typeof row.encrypted_token === "string" ? row.encrypted_token : null;
  return {
    id: String(row.id),
    name: String(row.name),
    serviceType: String(row.service_type),
    warehouseLocation: String(row.warehouse_location),
    sourceType: row.source_type as DataSourceType,
    weightUnit: (row.weight_unit as WeightUnit | undefined) ?? "kg",
    sourceUrl: String(row.source_url),
    spreadsheetId: String(row.spreadsheet_id ?? ""),
    sheetGid: String(row.sheet_gid ?? ""),
    columnMapping: (row.column_mapping as DataSourceColumnMapping) ?? {},
    notes: String(row.notes ?? ""),
    hasSecretToken: Boolean(encryptedToken),
    maskedSecretToken: encryptedToken ? maskSecret(encryptedToken) : null,
    encryptedToken,
    syncStartDate: row.sync_start_date ? String(row.sync_start_date) : null,
    isActive: Boolean(row.is_active),
    isArchived: Boolean(row.is_archived),
    lastSyncedAt: row.last_synced_at ? new Date(String(row.last_synced_at)).toISOString() : null,
    lastSyncSummary: (row.last_sync_summary as DataSourceSyncSummary | null) ?? null,
    createdAt: row.created_at
      ? new Date(String(row.created_at)).toISOString()
      : new Date().toISOString(),
    updatedAt: row.updated_at
      ? new Date(String(row.updated_at)).toISOString()
      : new Date().toISOString(),
  };
}

export async function listStoredDataSources(includeArchived = false): Promise<StoredDataSource[]> {
  const pool = getPool();
  if (pool) {
    try {
      const res = await pool.query(
        includeArchived
          ? "SELECT * FROM data_sources ORDER BY is_archived ASC, created_at ASC"
          : "SELECT * FROM data_sources WHERE is_archived = FALSE ORDER BY created_at ASC",
      );
      return res.rows.map((row) => mapPgDataSource(row));
    } catch (err) {
      console.warn("Failed listing data_sources from PostgreSQL:", err);
    }
  }

  return inMemoryOpsStore.dataSources.filter((s) => includeArchived || !s.isArchived);
}

export async function listDataSources(includeArchived = false): Promise<DataSourceRecord[]> {
  const sources = await listStoredDataSources(includeArchived);
  return sources.map(toPublicDataSource);
}

export async function getDataSourceInternalById(id: string): Promise<StoredDataSource | null> {
  const sources = await listStoredDataSources(true);
  return sources.find((s) => s.id === id) ?? null;
}

export type CreateDataSourceInput = {
  name: string;
  serviceType: string;
  warehouseLocation: string;
  sourceType: DataSourceType;
  weightUnit?: WeightUnit;
  sourceUrl: string;
  spreadsheetId?: string;
  sheetGid?: string;
  columnMapping?: DataSourceColumnMapping;
  notes?: string;
  secretToken?: string | null;
  syncStartDate?: string | null;
  isActive?: boolean;
};

export async function createDataSource(input: CreateDataSourceInput): Promise<DataSourceRecord> {
  const now = new Date().toISOString();
  const encryptedToken = encryptSecret(input.secretToken);
  const record: StoredDataSource = {
    id: `ds-${randomUUID().slice(0, 8)}`,
    name: input.name.trim(),
    serviceType: input.serviceType.trim(),
    warehouseLocation: input.warehouseLocation.trim(),
    sourceType: input.sourceType,
    weightUnit: input.weightUnit ?? "kg",
    sourceUrl: input.sourceUrl.trim(),
    spreadsheetId: (input.spreadsheetId ?? "").trim(),
    sheetGid: (input.sheetGid ?? "").trim(),
    columnMapping: input.columnMapping ?? {},
    notes: (input.notes ?? "").trim(),
    hasSecretToken: Boolean(encryptedToken),
    maskedSecretToken: encryptedToken ? maskSecret(encryptedToken) : null,
    encryptedToken,
    syncStartDate: input.syncStartDate ? input.syncStartDate.trim() : null,
    isActive: input.isActive ?? true,
    isArchived: false,
    lastSyncedAt: null,
    lastSyncSummary: null,
    createdAt: now,
    updatedAt: now,
  };

  inMemoryOpsStore.dataSources = [...inMemoryOpsStore.dataSources, record];
  saveOpsStore(inMemoryOpsStore);

  const pool = getPool();
  if (pool) {
    try {
      await pool.query(
        `INSERT INTO data_sources (
           id, name, service_type, warehouse_location, source_type, weight_unit, source_url,
           spreadsheet_id, sheet_gid, column_mapping, notes, encrypted_token,
           sync_start_date, is_active, is_archived, created_at, updated_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)`,
        [
          record.id,
          record.name,
          record.serviceType,
          record.warehouseLocation,
          record.sourceType,
          record.weightUnit,
          record.sourceUrl,
          record.spreadsheetId,
          record.sheetGid,
          JSON.stringify(record.columnMapping),
          record.notes,
          record.encryptedToken,
          record.syncStartDate,
          record.isActive,
          record.isArchived,
        ],
      );
    } catch (err) {
      console.warn("Failed inserting data_sources to PostgreSQL:", err);
    }
  }

  return toPublicDataSource(record);
}

export async function updateDataSource(
  id: string,
  patch: Partial<CreateDataSourceInput> & { isArchived?: boolean; clearSecretToken?: boolean },
): Promise<DataSourceRecord | null> {
  const existing = await getDataSourceInternalById(id);
  if (!existing) return null;

  let nextEncryptedToken = existing.encryptedToken;
  if (patch.clearSecretToken) {
    nextEncryptedToken = null;
  } else if (typeof patch.secretToken === "string" && patch.secretToken.trim()) {
    nextEncryptedToken = encryptSecret(patch.secretToken);
  }

  const updated: StoredDataSource = {
    ...existing,
    name: patch.name !== undefined ? patch.name.trim() : existing.name,
    serviceType: patch.serviceType !== undefined ? patch.serviceType.trim() : existing.serviceType,
    warehouseLocation:
      patch.warehouseLocation !== undefined
        ? patch.warehouseLocation.trim()
        : existing.warehouseLocation,
    sourceType: patch.sourceType !== undefined ? patch.sourceType : existing.sourceType,
    weightUnit: patch.weightUnit !== undefined ? patch.weightUnit : (existing.weightUnit ?? "kg"),
    sourceUrl: patch.sourceUrl !== undefined ? patch.sourceUrl.trim() : existing.sourceUrl,
    spreadsheetId:
      patch.spreadsheetId !== undefined ? patch.spreadsheetId.trim() : existing.spreadsheetId,
    sheetGid: patch.sheetGid !== undefined ? patch.sheetGid.trim() : existing.sheetGid,
    columnMapping: patch.columnMapping !== undefined ? patch.columnMapping : existing.columnMapping,
    notes: patch.notes !== undefined ? patch.notes.trim() : existing.notes,
    syncStartDate: patch.syncStartDate !== undefined ? patch.syncStartDate : existing.syncStartDate,
    isActive: patch.isActive !== undefined ? patch.isActive : existing.isActive,
    isArchived: patch.isArchived !== undefined ? patch.isArchived : existing.isArchived,
    encryptedToken: nextEncryptedToken,
    hasSecretToken: Boolean(nextEncryptedToken),
    maskedSecretToken: nextEncryptedToken ? maskSecret(nextEncryptedToken) : null,
    updatedAt: new Date().toISOString(),
  };

  inMemoryOpsStore.dataSources = inMemoryOpsStore.dataSources.map((s) =>
    s.id === id ? updated : s,
  );
  saveOpsStore(inMemoryOpsStore);

  const pool = getPool();
  if (pool) {
    try {
      await pool.query(
        `UPDATE data_sources SET
           name = $2,
           service_type = $3,
           warehouse_location = $4,
           source_type = $5,
           weight_unit = $6,
           source_url = $7,
           spreadsheet_id = $8,
           sheet_gid = $9,
           column_mapping = $10,
           notes = $11,
           encrypted_token = $12,
           sync_start_date = $13,
           is_active = $14,
           is_archived = $15,
           updated_at = CURRENT_TIMESTAMP
         WHERE id = $1`,
        [
          id,
          updated.name,
          updated.serviceType,
          updated.warehouseLocation,
          updated.sourceType,
          updated.weightUnit,
          updated.sourceUrl,
          updated.spreadsheetId,
          updated.sheetGid,
          JSON.stringify(updated.columnMapping),
          updated.notes,
          updated.encryptedToken,
          updated.syncStartDate,
          updated.isActive,
          updated.isArchived,
        ],
      );
    } catch (err) {
      console.warn("Failed updating data_sources in PostgreSQL:", err);
    }
  }

  return toPublicDataSource(updated);
}

export async function updateDataSourceSyncResult(
  id: string,
  summary: DataSourceSyncSummary,
  syncedAt: string,
): Promise<void> {
  inMemoryOpsStore.dataSources = inMemoryOpsStore.dataSources.map((s) =>
    s.id === id
      ? { ...s, lastSyncedAt: syncedAt, lastSyncSummary: summary, updatedAt: syncedAt }
      : s,
  );
  saveOpsStore(inMemoryOpsStore);

  const pool = getPool();
  if (pool) {
    try {
      await pool.query(
        `UPDATE data_sources
         SET last_synced_at = $2, last_sync_summary = $3, updated_at = CURRENT_TIMESTAMP
         WHERE id = $1`,
        [id, syncedAt, JSON.stringify(summary)],
      );
    } catch (err) {
      console.warn("Failed updating data_sources sync summary in PostgreSQL:", err);
    }
  }
}

export async function archiveDataSource(id: string): Promise<DataSourceRecord | null> {
  const archived = await updateDataSource(id, { isArchived: true, isActive: false });
  if (archived) {
    await replacePackagesForSource(id, []);
  }
  return archived;
}

export async function replacePackagesForSource(
  sourceId: string,
  packages: NormalizedPackage[],
  clientOverride?: {
    query: (text: string, values?: Array<string | number | boolean | null>) => Promise<unknown>;
    release: () => void;
  },
): Promise<void> {
  const pool = getPool();
  const client = clientOverride ?? (pool ? await pool.connect() : undefined);
  if (client) {
    try {
      await client.query("BEGIN");
      await client.query("DELETE FROM package_cache WHERE source_id = $1", [sourceId]);
      for (let offset = 0; offset < packages.length; offset += PACKAGE_CACHE_BATCH_SIZE) {
        const batch = packages.slice(offset, offset + PACKAGE_CACHE_BATCH_SIZE);
        const values: Array<string | number | boolean | null> = [];
        const tuples = batch.map((pkg) => {
          const firstIndex = values.length + 1;
          values.push(
            pkg.id,
            pkg.resi,
            pkg.customerName,
            pkg.serviceType,
            pkg.route,
            pkg.warehouseLocation,
            pkg.warehouseArrivedAt,
            pkg.lastUpdated,
            pkg.status,
            pkg.arrivedAtDestination,
            pkg.pickedUp,
            pkg.weight,
            pkg.realWeight,
            pkg.volumeWeight,
            pkg.billableWeight,
            pkg.price,
            pkg.notes,
            pkg.sourceId,
            pkg.sourceName,
            pkg.sourceType,
            pkg.syncedAt,
          );
          return `(${Array.from({ length: 21 }, (_, index) => `$${firstIndex + index}`).join(",")})`;
        });
        await client.query(
          `INSERT INTO package_cache (
             id, resi, customer_name, service_type, route, warehouse_location,
             warehouse_arrived_at, last_updated, status, arrived_at_destination,
             picked_up, weight, real_weight, volume_weight, billable_weight,
             price, notes, source_id, source_name, source_type, synced_at
           ) VALUES ${tuples.join(",")}
           ON CONFLICT (id) DO UPDATE SET
             resi = EXCLUDED.resi,
             customer_name = EXCLUDED.customer_name,
             service_type = EXCLUDED.service_type,
             route = EXCLUDED.route,
             warehouse_location = EXCLUDED.warehouse_location,
             warehouse_arrived_at = EXCLUDED.warehouse_arrived_at,
             last_updated = EXCLUDED.last_updated,
             status = EXCLUDED.status,
             arrived_at_destination = EXCLUDED.arrived_at_destination,
             picked_up = EXCLUDED.picked_up,
             weight = EXCLUDED.weight,
             real_weight = EXCLUDED.real_weight,
             volume_weight = EXCLUDED.volume_weight,
             billable_weight = EXCLUDED.billable_weight,
             price = EXCLUDED.price,
             notes = EXCLUDED.notes,
             source_name = EXCLUDED.source_name,
             source_type = EXCLUDED.source_type,
             synced_at = EXCLUDED.synced_at`,
          values,
        );
      }
      await client.query("COMMIT");
    } catch (err) {
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        console.error("Failed rolling back package_cache transaction:", rollbackError);
      }
      throw err;
    } finally {
      client.release();
    }
  }

  inMemoryOpsStore.packageCache = [
    ...inMemoryOpsStore.packageCache.filter((pkg) => pkg.sourceId !== sourceId),
    ...packages,
  ];
  saveOpsStore(inMemoryOpsStore);
}

type CachedPackageQuery = (
  text: string,
  values: string[],
) => Promise<{ rows: Array<Record<string, unknown>> }>;

function normalizeCachedPackageStatus(pkg: NormalizedPackage): NormalizedPackage {
  if (pkg.sourceType !== "google_sheets_csv" && pkg.sourceType !== "google_drive") return pkg;
  return {
    ...pkg,
    status: "Sudah Diterima di Gudang",
    arrivedAtDestination: false,
    pickedUp: false,
  };
}

function mapCachedPackageRow(row: Record<string, unknown>): NormalizedPackage {
  return normalizeCachedPackageStatus({
    id: String(row.id),
    resi: String(row.resi),
    customerName: String(row.customer_name ?? ""),
    packageNumber: null,
    serviceType: String(row.service_type ?? "Paket"),
    route: row.route ? String(row.route) : null,
    warehouseLocation: String(row.warehouse_location ?? "Gudang Jastip"),
    warehouseArrivedAt: row.warehouse_arrived_at ? String(row.warehouse_arrived_at) : null,
    lastUpdated: row.last_updated ? String(row.last_updated) : null,
    status: row.status as NormalizedPackage["status"],
    arrivedAtDestination: Boolean(row.arrived_at_destination),
    pickedUp: Boolean(row.picked_up),
    weight: row.weight ? String(row.weight) : null,
    realWeight: row.real_weight ? String(row.real_weight) : null,
    volumeWeight: row.volume_weight ? String(row.volume_weight) : null,
    billableWeight: row.billable_weight ? String(row.billable_weight) : null,
    price: row.price ? String(row.price) : null,
    notes: row.notes ? String(row.notes) : null,
    sourceId: String(row.source_id),
    sourceName: String(row.source_name),
    sourceType: row.source_type as NormalizedPackage["sourceType"],
    syncedAt: row.synced_at
      ? new Date(String(row.synced_at)).toISOString()
      : new Date().toISOString(),
  });
}

async function findCachedPackages(
  whereSql: string,
  values: string[],
  matchesInMemory: (pkg: NormalizedPackage) => boolean,
  queryOverride?: CachedPackageQuery,
): Promise<NormalizedPackage[]> {
  const query = `SELECT pc.*
    FROM package_cache pc
    JOIN data_sources ds
      ON ds.id = pc.source_id
     AND ds.is_active = TRUE
     AND ds.is_archived = FALSE
    WHERE ${whereSql}
    ORDER BY pc.synced_at DESC`;
  const pool = getPool();

  const executeQuery: CachedPackageQuery | undefined =
    queryOverride ??
    (pool
      ? (text, queryValues) => pool.query<Record<string, unknown>>(text, queryValues)
      : undefined);
  if (executeQuery) {
    try {
      const result = await executeQuery(query, values);
      return result.rows.map(mapCachedPackageRow);
    } catch (err) {
      console.warn("Failed querying package_cache from PostgreSQL:", err);
    }
  }

  const activeSources = new Set(
    inMemoryOpsStore.dataSources
      .filter((source) => source.isActive && !source.isArchived)
      .map((source) => source.id),
  );
  return inMemoryOpsStore.packageCache
    .filter((pkg) => activeSources.has(pkg.sourceId) && matchesInMemory(pkg))
    .map(normalizeCachedPackageStatus);
}

export async function listCachedPackages(): Promise<NormalizedPackage[]> {
  return findCachedPackages("TRUE", [], () => true);
}

export async function findCachedPackagesByResi(
  resi: string,
  queryOverride?: CachedPackageQuery,
): Promise<NormalizedPackage[]> {
  const normalizedResi = resi.trim().toUpperCase();
  if (!normalizedResi) return [];
  return findCachedPackages(
    "UPPER(pc.resi) = UPPER($1)",
    [normalizedResi],
    (pkg) => pkg.resi.trim().toUpperCase() === normalizedResi,
    queryOverride,
  );
}

export async function findCachedPackagesByResiSuffix(
  suffix: string,
  queryOverride?: CachedPackageQuery,
): Promise<NormalizedPackage[]> {
  const normalizedSuffix = suffix.trim().toUpperCase();
  if (!normalizedSuffix) return [];
  return findCachedPackages(
    "RIGHT(UPPER(BTRIM(pc.resi)), CHAR_LENGTH($1)) = $1",
    [normalizedSuffix],
    (pkg) => pkg.resi.trim().toUpperCase().endsWith(normalizedSuffix),
    queryOverride,
  );
}

export async function findCachedPackagesByName(
  name: string,
  queryOverride?: CachedPackageQuery,
): Promise<NormalizedPackage[]> {
  const normalizedName = name.trim().replace(/\s+/g, " ").toLowerCase();
  if (!normalizedName) return [];
  return findCachedPackages(
    `(
      LOWER(pc.customer_name) = LOWER($1)
      OR LOWER(REGEXP_REPLACE(BTRIM(pc.customer_name), '\\s+', ' ', 'g')) = LOWER($1)
    )`,
    [normalizedName],
    (pkg) => pkg.customerName.trim().replace(/\s+/g, " ").toLowerCase() === normalizedName,
    queryOverride,
  );
}

export async function findCachedPackagesForAdmin(filters: {
  from?: string;
  to?: string;
}): Promise<NormalizedPackage[]> {
  const clauses: string[] = [];
  const values: string[] = [];
  if (filters.from) {
    values.push(filters.from);
    clauses.push(
      `(pc.warehouse_arrived_at ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' AND pc.warehouse_arrived_at >= $${values.length})`,
    );
  }
  if (filters.to) {
    values.push(filters.to);
    clauses.push(
      `(pc.warehouse_arrived_at ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' AND pc.warehouse_arrived_at <= $${values.length})`,
    );
  }
  const whereSql = clauses.length ? clauses.join(" AND ") : "TRUE";
  const matchesInMemory = (pkg: NormalizedPackage) => {
    const date = pkg.warehouseArrivedAt?.slice(0, 10) ?? "";
    if (filters.from && (!date || date < filters.from)) return false;
    if (filters.to && (!date || date > filters.to)) return false;
    return true;
  };
  return findCachedPackages(whereSql, values, matchesInMemory);
}

export async function appendAuditLog(entry: {
  actorEmail: string;
  actorRole: "OWNER" | "ADMIN";
  action: string;
  target: string;
  beforeValue?: Record<string, unknown> | null;
  afterValue?: Record<string, unknown> | null;
  ipAddress?: string | null;
}): Promise<AuditLogEntry> {
  const record: AuditLogEntry = {
    id: `aud-${randomUUID()}`,
    createdAt: new Date().toISOString(),
    actorEmail: entry.actorEmail,
    actorRole: entry.actorRole,
    action: entry.action,
    target: entry.target,
    beforeValue: sanitizeAuditPayload(entry.beforeValue),
    afterValue: sanitizeAuditPayload(entry.afterValue),
    ipAddress: entry.ipAddress ?? null,
  };

  inMemoryOpsStore.auditLogs = [record, ...inMemoryOpsStore.auditLogs].slice(0, 500);
  saveOpsStore(inMemoryOpsStore);

  const pool = getPool();
  if (pool) {
    try {
      await pool.query(
        `INSERT INTO audit_logs (
           id, created_at, actor_email, actor_role, action, target,
           before_value, after_value, ip_address
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [
          record.id,
          record.createdAt,
          record.actorEmail,
          record.actorRole,
          record.action,
          record.target,
          record.beforeValue ? JSON.stringify(record.beforeValue) : null,
          record.afterValue ? JSON.stringify(record.afterValue) : null,
          record.ipAddress,
        ],
      );
    } catch (err) {
      console.warn("Failed writing audit_logs to PostgreSQL:", err);
    }
  }

  return record;
}

export async function listAuditLogs(limit = 100, actionFilter?: string): Promise<AuditLogEntry[]> {
  const pool = getPool();
  if (pool) {
    try {
      const res = actionFilter
        ? await pool.query(
            "SELECT * FROM audit_logs WHERE action = $1 ORDER BY created_at DESC LIMIT $2",
            [actionFilter, limit],
          )
        : await pool.query("SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT $1", [limit]);

      return res.rows.map((row): AuditLogEntry => ({
        id: String(row.id),
        createdAt: new Date(String(row.created_at)).toISOString(),
        actorEmail: String(row.actor_email),
        actorRole: String(row.actor_role).toUpperCase() === "OWNER" ? "OWNER" : "ADMIN",
        action: String(row.action),
        target: String(row.target),
        beforeValue: (row.before_value as Record<string, unknown> | null) ?? null,
        afterValue: (row.after_value as Record<string, unknown> | null) ?? null,
        ipAddress: row.ip_address ? String(row.ip_address) : null,
      }));
    } catch (err) {
      console.warn("Failed querying audit_logs from PostgreSQL:", err);
    }
  }

  return inMemoryOpsStore.auditLogs
    .filter((log) => !actionFilter || log.action === actionFilter)
    .slice(0, limit);
}

export async function findDbAdminUser(email: string): Promise<StoredAdminUser | null> {
  const normalized = email.trim().toLowerCase();
  const pool = getPool();
  if (pool) {
    try {
      const res = await pool.query(
        "SELECT * FROM admin_users WHERE LOWER(email) = $1 AND is_active = TRUE",
        [normalized],
      );
      const row = res.rows[0];
      if (row) {
        return {
          email: String(row.email).toLowerCase(),
          name: String(row.name),
          role: String(row.role).toUpperCase() === "OWNER" ? "OWNER" : "ADMIN",
          passwordHash: String(row.password_hash),
          isActive: Boolean(row.is_active),
          createdAt: new Date(String(row.created_at)).toISOString(),
        };
      }
    } catch (err) {
      console.warn("Failed querying admin_users from PostgreSQL:", err);
    }
  }

  return (
    inMemoryOpsStore.adminUsers.find((u) => u.email.toLowerCase() === normalized && u.isActive) ??
    null
  );
}

export function resetOpsStoreForTest(packageCache: NormalizedPackage[] = []) {
  inMemoryOpsStore = createInitialStore();
  inMemoryOpsStore.packageCache = packageCache;
}
