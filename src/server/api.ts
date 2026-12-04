import express, { type Request as ExpRequest, type Response as ExpResponse } from "express";
import { createHmac, timingSafeEqual } from "node:crypto";
import cors from "cors";
import dotenv from "dotenv";
import { z } from "zod";
import {
  getCMSData,
  saveCMSData,
  resetCMSDataToDefault,
  getDatabaseStatus,
  initDatabase,
  isTrackingDatabaseAvailable,
} from "./db";
import { type PublicTrackingResult, type Shipment } from "../lib/tracking";
import {
  appendAuditLog,
  archiveDataSource,
  createDataSource,
  findDbAdminUser,
  getDataSourceInternalById,
  getOperationalSettings,
  listAuditLogs,
  listDataSources,
  saveOperationalSettings,
  toPublicDataSource,
  updateDataSource,
} from "./ops-store";
import {
  filterPackagesForAdmin,
  AdminPackageSearchInputError,
  searchPackagesForAdmin,
  startDataSourceSyncScheduler,
  syncDataSourceById,
  testDataSourceConnection,
  unifiedPublicSearchByName,
  unifiedPublicSearchByResi,
} from "./package-service";
import { checkRateLimit, validateGoogleDataSourceUrl, verifyPassword } from "./security";

dotenv.config();

// Initialize storage before the process-local data-source scheduler starts.
initDatabase()
  .catch((err: unknown) => {
    console.error("Database initialization failed:", err);
  })
  .then(() => {
    if (process.env.NODE_ENV !== "test") startDataSourceSyncScheduler();
  });

export const app = express();

app.use(cors());
app.use(express.json({ limit: "10mb" }));

export type ActorRole = "OWNER" | "ADMIN";

export interface AuthenticatedActor {
  email: string;
  name: string;
  role: ActorRole;
}

type ConfiguredAccount = {
  email: string;
  name: string;
  role: ActorRole;
  secret: string;
};

type ApiResponseResult = {
  status: number;
  payload: unknown;
};

const DataSourceInputSchema = z.object({
  name: z.string().trim().min(2, "Nama sumber data minimal 2 karakter.").max(255),
  serviceType: z.string().trim().min(1, "Layanan terkait wajib diisi.").max(128),
  warehouseLocation: z.string().trim().min(1, "Lokasi gudang wajib diisi.").max(128),
  sourceType: z.enum(["google_sheets_csv", "google_sheets_api", "apps_script", "google_drive"]),
  weightUnit: z.enum(["gram", "kg", "auto"]).optional().default("kg"),
  sourceUrl: z.string().trim().min(8, "URL sumber data wajib diisi.").max(2048),
  spreadsheetId: z.string().trim().max(255).optional().default(""),
  sheetGid: z.string().trim().max(64).optional().default(""),
  columnMapping: z
    .object({
      resi: z.string().trim().max(128).optional(),
      customerName: z.string().trim().max(128).optional(),
      serviceType: z.string().trim().max(128).optional(),
      warehouseLocation: z.string().trim().max(128).optional(),
      warehouseArrivedAt: z.string().trim().max(128).optional(),
      status: z.string().trim().max(128).optional(),
      weight: z.string().trim().max(128).optional(),
      price: z.string().trim().max(128).optional(),
      notes: z.string().trim().max(128).optional(),
    })
    .optional()
    .default({}),
  notes: z.string().trim().max(1000).optional().default(""),
  secretToken: z.string().trim().max(512).nullable().optional(),
  clearSecretToken: z.boolean().optional(),
  syncStartDate: z
    .string()
    .trim()
    .regex(/^$|^\d{4}-\d{2}-\d{2}$/, "Format tanggal harus YYYY-MM-DD.")
    .nullable()
    .optional(),
  isActive: z.boolean().optional().default(true),
});

const DataSourceUpdateSchema = DataSourceInputSchema.partial();

const OperationalSettingsSchema = z.object({
  syncStartDate: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Format tanggal mulai sinkronisasi harus YYYY-MM-DD.")
    .optional(),
  searchWindowMonths: z
    .number()
    .int()
    .min(1, "Rentang pencarian minimal 1 bulan.")
    .max(120, "Rentang pencarian maksimal 120 bulan.")
    .optional(),
  applySearchWindowToPublic: z.boolean().optional(),
});

const ExportLogSchema = z.object({
  service: z.string().max(128).optional().default("Semua"),
  from: z.string().max(64).optional().default(""),
  to: z.string().max(64).optional().default(""),
  rowCount: z.number().int().min(0),
  columns: z.array(z.string().max(64)).min(1),
  includesInternal: z.boolean().default(false),
  orientation: z.string().max(32).default("auto"),
  filename: z.string().max(255).default("laporan.pdf"),
});

function getSessionSecret(): string | null {
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.length < 32) return null;
  return secret;
}

function getEnvAccounts(): ConfiguredAccount[] {
  const accounts: ConfiguredAccount[] = [];

  const ownerEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const ownerPassword = process.env.ADMIN_PASSWORD?.trim();
  if (ownerEmail && ownerPassword && ownerPassword.length >= 10) {
    accounts.push({
      email: ownerEmail,
      name: "Owner Jastip Anggun Jaya",
      role: "OWNER",
      secret: ownerPassword,
    });
  }

  const rawUsers = process.env.ADMIN_USERS?.trim();
  if (rawUsers) {
    if (rawUsers.startsWith("[")) {
      try {
        const parsed = JSON.parse(rawUsers) as Array<{
          email?: string;
          password?: string;
          passwordHash?: string;
          role?: string;
          name?: string;
        }>;
        for (const item of parsed) {
          const email = item.email?.trim().toLowerCase();
          const secret = (item.passwordHash || item.password)?.trim();
          if (!email || !secret || secret.length < 8) continue;
          accounts.push({
            email,
            name: item.name?.trim() || "Admin Operasional",
            role: item.role?.toUpperCase() === "OWNER" ? "OWNER" : "ADMIN",
            secret,
          });
        }
      } catch (err) {
        console.warn("Invalid JSON in ADMIN_USERS env variable:", err);
      }
    } else {
      for (const entry of rawUsers.split(";")) {
        const trimmed = entry.trim();
        if (!trimmed) continue;
        const [emailPart, secretPart, rolePart, namePart] = trimmed.split("|");
        const email = emailPart?.trim().toLowerCase();
        const secret = secretPart?.trim();
        if (!email || !secret || secret.length < 8) continue;
        accounts.push({
          email,
          name: namePart?.trim() || "Admin Operasional",
          role: rolePart?.trim().toUpperCase() === "OWNER" ? "OWNER" : "ADMIN",
          secret,
        });
      }
    }
  }

  return accounts;
}

function isAuthConfigured(): boolean {
  return Boolean(getSessionSecret() && getEnvAccounts().length > 0);
}

export function createAuthToken(actor: AuthenticatedActor, sessionSecret: string): string {
  const payload = {
    email: actor.email,
    name: actor.name,
    role: actor.role,
    exp: Date.now() + 8 * 60 * 60 * 1000,
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = createHmac("sha256", sessionSecret).update(encodedPayload).digest("base64url");
  return `${encodedPayload}.${signature}`;
}

export async function verifyAuthToken(
  token: string | null | undefined,
): Promise<AuthenticatedActor | null> {
  const sessionSecret = getSessionSecret();
  if (!token || !sessionSecret) return null;

  try {
    const [encodedPayload, signature, extra] = token.split(".");
    if (!encodedPayload || !signature || extra) return null;

    const expected = createHmac("sha256", sessionSecret).update(encodedPayload).digest();
    const received = Buffer.from(signature, "base64url");
    if (received.length !== expected.length || !timingSafeEqual(received, expected)) return null;

    const parsed = JSON.parse(Buffer.from(encodedPayload, "base64url").toString("utf-8")) as {
      email?: string;
      name?: string;
      role?: string;
      exp?: number;
    };
    if (!parsed.email || typeof parsed.exp !== "number" || parsed.exp <= Date.now()) {
      return null;
    }

    const email = parsed.email.trim().toLowerCase();
    const envAccount = getEnvAccounts().find((acc) => acc.email === email);
    if (envAccount) {
      return {
        email: envAccount.email,
        name: envAccount.name,
        role: envAccount.role,
      };
    }

    const dbAccount = await findDbAdminUser(email);
    if (dbAccount) {
      return {
        email: dbAccount.email,
        name: dbAccount.name,
        role: dbAccount.role,
      };
    }

    return null;
  } catch {
    return null;
  }
}

function extractBearerToken(authHeader: string | undefined | null): string | null {
  return authHeader?.startsWith("Bearer ") ? authHeader.slice(7).trim() : null;
}

export async function authenticateAuthorization(
  authHeader: string | undefined | null,
): Promise<AuthenticatedActor | null> {
  return verifyAuthToken(extractBearerToken(authHeader));
}

export function checkActorPermission(
  actor: AuthenticatedActor | null,
  requiredRole: ActorRole | "ANY_ADMIN",
):
  { allowed: true; actor: AuthenticatedActor } | { allowed: false; status: number; error: string } {
  if (!actor) {
    return {
      allowed: false,
      status: 401,
      error: "Sesi admin tidak valid atau telah berakhir.",
    };
  }
  if (requiredRole === "OWNER" && actor.role !== "OWNER") {
    return {
      allowed: false,
      status: 403,
      error: "Akses ditolak. Fitur ini hanya tersedia untuk akun OWNER.",
    };
  }
  return { allowed: true, actor };
}

function requireAdmin(req: ExpRequest, res: ExpResponse, next: express.NextFunction): void {
  authenticateAuthorization(req.headers.authorization)
    .then((actor) => {
      const check = checkActorPermission(actor, "ANY_ADMIN");
      if (!check.allowed) {
        res.status(check.status).json({ success: false, error: check.error });
        return;
      }
      (req as ExpRequest & { actor?: AuthenticatedActor }).actor = check.actor;
      next();
    })
    .catch(() => {
      res.status(401).json({ success: false, error: "Sesi admin tidak valid." });
    });
}

function requireOwner(req: ExpRequest, res: ExpResponse, next: express.NextFunction): void {
  authenticateAuthorization(req.headers.authorization)
    .then((actor) => {
      const check = checkActorPermission(actor, "OWNER");
      if (!check.allowed) {
        res.status(check.status).json({ success: false, error: check.error });
        return;
      }
      (req as ExpRequest & { actor?: AuthenticatedActor }).actor = check.actor;
      next();
    })
    .catch(() => {
      res.status(401).json({ success: false, error: "Sesi admin tidak valid." });
    });
}

function getRequestIp(
  headers: { get?: (name: string) => string | null } | Record<string, unknown>,
  fallback?: string,
): string | null {
  const forwarded =
    typeof headers.get === "function"
      ? headers.get("x-forwarded-for")
      : (headers["x-forwarded-for"] as string | undefined);
  if (typeof forwarded === "string" && forwarded.trim()) {
    return forwarded.split(",")[0]?.trim() ?? null;
  }
  return fallback ?? null;
}

type PublicTrackingSearch = {
  searchBy: "name" | "resi";
  value: string;
};

function parsePublicTrackingSearch(body: unknown): PublicTrackingSearch | null {
  if (!body || typeof body !== "object") return null;
  const input = body as Record<string, unknown>;
  if (input.searchBy === "name" && typeof input.name === "string") {
    const name = input.name.trim();
    return name && name.length <= 255 ? { searchBy: "name", value: name } : null;
  }
  if (input.searchBy === "resi" && typeof input.resi === "string") {
    const resi = input.resi.trim();
    return resi && resi.length <= 64 ? { searchBy: "resi", value: resi } : null;
  }
  return null;
}

async function searchPublicTracking(body: unknown): Promise<{
  status: number;
  payload: { success: boolean; data?: PublicTrackingResult[]; error?: string };
}> {
  const search = parsePublicTrackingSearch(body);
  if (!search) {
    return {
      status: 400,
      payload: {
        success: false,
        error: "Masukkan nama konsumen atau nomor resi yang valid.",
      },
    };
  }

  try {
    let data: PublicTrackingResult[];
    if (search.searchBy === "name") {
      data = await unifiedPublicSearchByName(search.value);
    } else {
      const result = await unifiedPublicSearchByResi(search.value);
      data = result ? [result] : [];
    }
    if (data.length === 0) {
      return {
        status: 404,
        payload: {
          success: false,
          error:
            search.searchBy === "name"
              ? "Paket dengan nama tersebut tidak ditemukan. Pastikan ejaan nama sesuai data pendaftaran."
              : "Nomor resi tidak ditemukan atau belum dapat diverifikasi. Periksa kembali nomor resi Anda.",
        },
      };
    }
    return { status: 200, payload: { success: true, data } };
  } catch (err: unknown) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    console.warn("Public package tracking failed:", errorMsg);
    return {
      status: 503,
      payload: {
        success: false,
        error: "Layanan pelacakan sementara tidak tersedia. Silakan coba lagi atau hubungi admin.",
      },
    };
  }
}

async function handleLoginAttempt(body: unknown): Promise<ApiResponseResult> {
  const { email, password } = (body as { email?: unknown; password?: unknown }) || {};
  const sessionSecret = getSessionSecret();
  const envAccounts = getEnvAccounts();

  if (!sessionSecret || envAccounts.length === 0) {
    return {
      status: 503,
      payload: {
        success: false,
        error:
          "Login admin belum dikonfigurasi. Periksa ADMIN_EMAIL, ADMIN_PASSWORD (minimal 10 karakter), dan SESSION_SECRET (minimal 32 karakter).",
      },
    };
  }

  if (typeof email !== "string" || typeof password !== "string") {
    return {
      status: 401,
      payload: { success: false, error: "Email atau kata sandi admin tidak sesuai." },
    };
  }

  const normalizedEmail = email.trim().toLowerCase();
  const trimmedPassword = password.trim();

  const envMatch = envAccounts.find((acc) => acc.email === normalizedEmail);
  if (envMatch && verifyPassword(trimmedPassword, envMatch.secret)) {
    const actor: AuthenticatedActor = {
      email: envMatch.email,
      name: envMatch.name,
      role: envMatch.role,
    };
    const token = createAuthToken(actor, sessionSecret);
    return {
      status: 200,
      payload: { success: true, token, user: actor },
    };
  }

  const dbUser = await findDbAdminUser(normalizedEmail);
  if (dbUser && verifyPassword(trimmedPassword, dbUser.passwordHash)) {
    const actor: AuthenticatedActor = {
      email: dbUser.email,
      name: dbUser.name,
      role: dbUser.role,
    };
    const token = createAuthToken(actor, sessionSecret);
    return {
      status: 200,
      payload: { success: true, token, user: actor },
    };
  }

  return {
    status: 401,
    payload: {
      success: false,
      error: "Email atau kata sandi admin tidak sesuai.",
    },
  };
}

async function getHealthStatus() {
  const trackingDatabaseConnected = await isTrackingDatabaseAvailable();
  const adminAuthConfigured = isAuthConfigured();
  const ready = trackingDatabaseConnected && adminAuthConfigured;
  return {
    status: ready ? "ok" : "degraded",
    ready,
    timestamp: new Date().toISOString(),
    database: getDatabaseStatus(),
    trackingDatabaseConnected,
    adminAuthConfigured,
  };
}

// Shared operational route handlers (used by both Express and handleFetchApi)
export async function handleCreateDataSource(
  body: unknown,
  actor: AuthenticatedActor,
  ipAddress: string | null,
): Promise<ApiResponseResult> {
  const parsed = DataSourceInputSchema.safeParse(body);
  if (!parsed.success) {
    return {
      status: 400,
      payload: {
        success: false,
        error: parsed.error.issues[0]?.message || "Data sumber tidak valid.",
      },
    };
  }

  const urlCheck = validateGoogleDataSourceUrl(parsed.data.sourceUrl);
  if (!urlCheck.valid) {
    return { status: 400, payload: { success: false, error: urlCheck.error } };
  }

  const created = await createDataSource({
    ...parsed.data,
    sourceUrl: urlCheck.normalizedUrl,
    spreadsheetId: parsed.data.spreadsheetId || urlCheck.spreadsheetId || "",
    sheetGid: parsed.data.sheetGid || urlCheck.sheetGid || "",
  });

  await appendAuditLog({
    actorEmail: actor.email,
    actorRole: actor.role,
    action: "CREATE_DATA_SOURCE",
    target: `data_sources/${created.id}`,
    beforeValue: null,
    afterValue: {
      name: created.name,
      serviceType: created.serviceType,
      warehouseLocation: created.warehouseLocation,
      sourceType: created.sourceType,
      weightUnit: created.weightUnit,
      sourceUrl: created.sourceUrl,
      isActive: created.isActive,
      syncStartDate: created.syncStartDate,
    },
    ipAddress,
  });

  return { status: 201, payload: { success: true, data: created } };
}

export async function handleUpdateDataSource(
  id: string,
  body: unknown,
  actor: AuthenticatedActor,
  ipAddress: string | null,
): Promise<ApiResponseResult> {
  const existing = await getDataSourceInternalById(id);
  if (!existing) {
    return { status: 404, payload: { success: false, error: "Sumber data tidak ditemukan." } };
  }

  const parsed = DataSourceUpdateSchema.safeParse(body);
  if (!parsed.success) {
    return {
      status: 400,
      payload: {
        success: false,
        error: parsed.error.issues[0]?.message || "Perubahan data sumber tidak valid.",
      },
    };
  }

  const patch = { ...parsed.data };
  if (patch.sourceUrl !== undefined) {
    const urlCheck = validateGoogleDataSourceUrl(patch.sourceUrl);
    if (!urlCheck.valid) {
      return { status: 400, payload: { success: false, error: urlCheck.error } };
    }
    patch.sourceUrl = urlCheck.normalizedUrl;
    if (!patch.spreadsheetId && urlCheck.spreadsheetId) {
      patch.spreadsheetId = urlCheck.spreadsheetId;
    }
    if (!patch.sheetGid && urlCheck.sheetGid) {
      patch.sheetGid = urlCheck.sheetGid;
    }
  }

  const beforePublic = toPublicDataSource(existing);
  const updated = await updateDataSource(id, patch);
  if (!updated) {
    return { status: 404, payload: { success: false, error: "Sumber data tidak ditemukan." } };
  }

  await appendAuditLog({
    actorEmail: actor.email,
    actorRole: actor.role,
    action: "UPDATE_DATA_SOURCE",
    target: `data_sources/${id}`,
    beforeValue: {
      name: beforePublic.name,
      sourceUrl: beforePublic.sourceUrl,
      serviceType: beforePublic.serviceType,
      weightUnit: beforePublic.weightUnit,
      isActive: beforePublic.isActive,
      syncStartDate: beforePublic.syncStartDate,
    },
    afterValue: {
      name: updated.name,
      sourceUrl: updated.sourceUrl,
      serviceType: updated.serviceType,
      weightUnit: updated.weightUnit,
      isActive: updated.isActive,
      syncStartDate: updated.syncStartDate,
    },
    ipAddress,
  });

  return { status: 200, payload: { success: true, data: updated } };
}

export async function handleArchiveDataSource(
  id: string,
  actor: AuthenticatedActor,
  ipAddress: string | null,
): Promise<ApiResponseResult> {
  const existing = await getDataSourceInternalById(id);
  if (!existing) {
    return { status: 404, payload: { success: false, error: "Sumber data tidak ditemukan." } };
  }

  const archived = await archiveDataSource(id);
  await appendAuditLog({
    actorEmail: actor.email,
    actorRole: actor.role,
    action: "ARCHIVE_DATA_SOURCE",
    target: `data_sources/${id}`,
    beforeValue: {
      name: existing.name,
      isActive: existing.isActive,
      isArchived: existing.isArchived,
    },
    afterValue: { name: existing.name, isActive: false, isArchived: true },
    ipAddress,
  });

  return { status: 200, payload: { success: true, data: archived } };
}

export async function handleTestDataSource(
  id: string,
  actor: AuthenticatedActor,
  ipAddress: string | null,
): Promise<ApiResponseResult> {
  const rate = checkRateLimit(`test:${actor.email}`, 20, 60_000);
  if (!rate.allowed) {
    return {
      status: 429,
      payload: {
        success: false,
        error: `Terlalu banyak permintaan tes koneksi. Coba lagi dalam ${rate.retryAfterSeconds} detik.`,
      },
    };
  }

  const result = await testDataSourceConnection(id);
  await appendAuditLog({
    actorEmail: actor.email,
    actorRole: actor.role,
    action: "TEST_DATA_SOURCE",
    target: `data_sources/${id}`,
    beforeValue: null,
    afterValue: {
      ok: result.ok,
      rowCount: result.rowCount,
      message: result.message,
    },
    ipAddress,
  });

  return { status: 200, payload: { success: result.ok, data: result } };
}

export async function handleSyncDataSource(
  id: string,
  actor: AuthenticatedActor,
  ipAddress: string | null,
): Promise<ApiResponseResult> {
  const rate = checkRateLimit(`sync:${actor.email}`, 12, 60_000);
  if (!rate.allowed) {
    return {
      status: 429,
      payload: {
        success: false,
        error: `Terlalu banyak permintaan sinkronisasi. Coba lagi dalam ${rate.retryAfterSeconds} detik.`,
      },
    };
  }

  const result = await syncDataSourceById(id);
  await appendAuditLog({
    actorEmail: actor.email,
    actorRole: actor.role,
    action: "SYNC_DATA_SOURCE",
    target: `data_sources/${id}`,
    beforeValue: null,
    afterValue: result.summary as unknown as Record<string, unknown>,
    ipAddress,
  });

  return { status: 200, payload: { success: result.ok, data: result.summary } };
}

export async function handleUpdateOperationalSettings(
  body: unknown,
  actor: AuthenticatedActor,
  ipAddress: string | null,
): Promise<ApiResponseResult> {
  const parsed = OperationalSettingsSchema.safeParse(body);
  if (!parsed.success) {
    return {
      status: 400,
      payload: {
        success: false,
        error: parsed.error.issues[0]?.message || "Pengaturan tidak valid.",
      },
    };
  }

  const before = await getOperationalSettings();
  const after = await saveOperationalSettings(parsed.data, actor.email);

  await appendAuditLog({
    actorEmail: actor.email,
    actorRole: actor.role,
    action: "UPDATE_SETTINGS",
    target: "app_settings/main",
    beforeValue: before as unknown as Record<string, unknown>,
    afterValue: after as unknown as Record<string, unknown>,
    ipAddress,
  });

  return { status: 200, payload: { success: true, data: after } };
}

export async function handleExportAuditLog(
  body: unknown,
  actor: AuthenticatedActor,
  ipAddress: string | null,
): Promise<ApiResponseResult> {
  const parsed = ExportLogSchema.safeParse(body);
  if (!parsed.success) {
    return {
      status: 400,
      payload: { success: false, error: "Data log ekspor tidak valid." },
    };
  }

  const logEntry = await appendAuditLog({
    actorEmail: actor.email,
    actorRole: actor.role,
    action: "EXPORT_PDF",
    target: parsed.data.filename,
    beforeValue: null,
    afterValue: parsed.data as unknown as Record<string, unknown>,
    ipAddress,
  });

  return { status: 200, payload: { success: true, data: logEntry } };
}

// ==================== EXPRESS ROUTES ====================

app.post("/api/public/track", async (req: ExpRequest, res: ExpResponse) => {
  const result = await searchPublicTracking(req.body);
  return res.status(result.status).json(result.payload);
});

app.get("/api/health", async (req: ExpRequest, res: ExpResponse) => {
  const health = await getHealthStatus();
  const strict = req.query.strict === "1" || req.query.strict === "true";
  res.status(!strict || health.ready ? 200 : 503).json(health);
});

app.post("/api/auth/login", async (req: ExpRequest, res: ExpResponse) => {
  const result = await handleLoginAttempt(req.body);
  res.status(result.status).json(result.payload);
});

app.get("/api/auth/me", async (req: ExpRequest, res: ExpResponse) => {
  const actor = await authenticateAuthorization(req.headers.authorization);
  if (actor) {
    return res.json({ authenticated: true, user: actor });
  }
  return res
    .status(401)
    .json({ authenticated: false, error: "Sesi tidak valid atau telah berakhir" });
});

app.post("/api/auth/logout", (_req: ExpRequest, res: ExpResponse) => {
  res.json({ success: true, message: "Logged out" });
});

// Admin operational package endpoints (ADMIN + OWNER)
app.get("/api/admin/packages/search", requireAdmin, async (req: ExpRequest, res: ExpResponse) => {
  const resi = typeof req.query.resi === "string" ? req.query.resi : "";
  const includeAllHistory =
    req.query.includeAllHistory === "1" || req.query.includeAllHistory === "true";
  try {
    const result = await searchPackagesForAdmin(resi, { includeAllHistory });
    res.json({ success: true, data: result });
  } catch (error: unknown) {
    if (error instanceof AdminPackageSearchInputError) {
      return res.status(400).json({ success: false, error: error.message });
    }
    console.error("Admin package search failed to read the tracking database:", error);
    res.status(503).json({
      success: false,
      error:
        "Gagal membaca database tracking. Pastikan PostgreSQL tersedia dan TRACKING_DATABASE_URL mengarah ke database JASTIPNEW.",
    });
  }
});

app.get("/api/admin/packages", requireAdmin, async (req: ExpRequest, res: ExpResponse) => {
  try {
    const result = await filterPackagesForAdmin({
      service: typeof req.query.service === "string" ? req.query.service : undefined,
      from: typeof req.query.from === "string" ? req.query.from : undefined,
      to: typeof req.query.to === "string" ? req.query.to : undefined,
      warehouse: typeof req.query.warehouse === "string" ? req.query.warehouse : undefined,
      status: typeof req.query.status === "string" ? req.query.status : undefined,
      search: typeof req.query.search === "string" ? req.query.search : undefined,
      includeAllHistory:
        req.query.includeAllHistory === "1" || req.query.includeAllHistory === "true",
      ...(req.query.all === "1" || req.query.all === "true"
        ? {}
        : {
            page: typeof req.query.page === "string" ? Number(req.query.page) : 1,
            pageSize: typeof req.query.pageSize === "string" ? Number(req.query.pageSize) : 8,
          }),
    });
    res.json({ success: true, data: result });
  } catch (error: unknown) {
    console.error("Admin package list failed to read the tracking database:", error);
    res.status(503).json({
      success: false,
      error:
        "Gagal membaca database tracking. Pastikan PostgreSQL tersedia dan TRACKING_DATABASE_URL mengarah ke database JASTIPNEW.",
    });
  }
});

app.post(
  "/api/admin/packages/export-log",
  requireAdmin,
  async (req: ExpRequest & { actor?: AuthenticatedActor }, res: ExpResponse) => {
    const result = await handleExportAuditLog(
      req.body,
      req.actor!,
      getRequestIp(req.headers, req.ip),
    );
    res.status(result.status).json(result.payload);
  },
);

// OWNER-only data sources, operational settings & audit logs
app.get("/api/admin/data-sources", requireOwner, async (req: ExpRequest, res: ExpResponse) => {
  const includeArchived = req.query.includeArchived === "1" || req.query.includeArchived === "true";
  const sources = await listDataSources(includeArchived);
  res.json({ success: true, data: sources });
});

app.post(
  "/api/admin/data-sources",
  requireOwner,
  async (req: ExpRequest & { actor?: AuthenticatedActor }, res: ExpResponse) => {
    const result = await handleCreateDataSource(
      req.body,
      req.actor!,
      getRequestIp(req.headers, req.ip),
    );
    res.status(result.status).json(result.payload);
  },
);

app.put(
  "/api/admin/data-sources/:id",
  requireOwner,
  async (req: ExpRequest & { actor?: AuthenticatedActor }, res: ExpResponse) => {
    const result = await handleUpdateDataSource(
      String(req.params.id ?? ""),
      req.body,
      req.actor!,
      getRequestIp(req.headers, req.ip),
    );
    res.status(result.status).json(result.payload);
  },
);

app.delete(
  "/api/admin/data-sources/:id",
  requireOwner,
  async (req: ExpRequest & { actor?: AuthenticatedActor }, res: ExpResponse) => {
    const result = await handleArchiveDataSource(
      String(req.params.id ?? ""),
      req.actor!,
      getRequestIp(req.headers, req.ip),
    );
    res.status(result.status).json(result.payload);
  },
);

app.post(
  "/api/admin/data-sources/:id/test",
  requireOwner,
  async (req: ExpRequest & { actor?: AuthenticatedActor }, res: ExpResponse) => {
    const result = await handleTestDataSource(
      String(req.params.id ?? ""),
      req.actor!,
      getRequestIp(req.headers, req.ip),
    );
    res.status(result.status).json(result.payload);
  },
);

app.post(
  "/api/admin/data-sources/:id/sync",
  requireOwner,
  async (req: ExpRequest & { actor?: AuthenticatedActor }, res: ExpResponse) => {
    const result = await handleSyncDataSource(
      String(req.params.id ?? ""),
      req.actor!,
      getRequestIp(req.headers, req.ip),
    );
    res.status(result.status).json(result.payload);
  },
);

app.get("/api/admin/settings", requireOwner, async (_req: ExpRequest, res: ExpResponse) => {
  const settings = await getOperationalSettings();
  res.json({ success: true, data: settings });
});

app.put(
  "/api/admin/settings",
  requireOwner,
  async (req: ExpRequest & { actor?: AuthenticatedActor }, res: ExpResponse) => {
    const result = await handleUpdateOperationalSettings(
      req.body,
      req.actor!,
      getRequestIp(req.headers, req.ip),
    );
    res.status(result.status).json(result.payload);
  },
);

app.get("/api/admin/audit-logs", requireOwner, async (req: ExpRequest, res: ExpResponse) => {
  const limit = Math.min(500, Math.max(1, Number(req.query.limit ?? 100) || 100));
  const action =
    typeof req.query.action === "string" && req.query.action.trim()
      ? req.query.action.trim()
      : undefined;
  const logs = await listAuditLogs(limit, action);
  res.json({ success: true, data: logs });
});

// Existing CMS endpoints
app.get("/api/cms", async (req: ExpRequest, res: ExpResponse) => {
  try {
    const data = await getCMSData();
    const actor = await authenticateAuthorization(req.headers.authorization);
    res.json({
      success: true,
      data: actor ? data : { ...data, shipments: [] },
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Unknown error";
    res.status(500).json({ success: false, error: message });
  }
});

app.put("/api/cms", requireAdmin, async (req: ExpRequest, res: ExpResponse) => {
  try {
    const content = req.body;
    if (!content || typeof content !== "object") {
      return res.status(400).json({ success: false, error: "Invalid body" });
    }
    const saved = await saveCMSData(content);
    res.json({ success: true, data: saved });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Unknown error";
    res.status(500).json({ success: false, error: message });
  }
});

app.post("/api/cms/reset", requireAdmin, async (_req: ExpRequest, res: ExpResponse) => {
  try {
    const resetData = await resetCMSDataToDefault();
    res.json({ success: true, data: resetData });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Unknown error";
    res.status(500).json({ success: false, error: message });
  }
});

app.get("/api/shipments", requireAdmin, async (_req: ExpRequest, res: ExpResponse) => {
  try {
    const data = await getCMSData();
    res.json({ success: true, data: data.shipments || [] });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Unknown error";
    res.status(500).json({ success: false, error: message });
  }
});

app.post("/api/shipments", requireAdmin, async (req: ExpRequest, res: ExpResponse) => {
  try {
    const newShipment = req.body as Shipment;
    if (!newShipment.resi || !newShipment.name) {
      return res.status(400).json({ success: false, error: "Resi and name are required" });
    }

    const current = await getCMSData();
    const existingIndex = current.shipments.findIndex(
      (s) => s.resi.toUpperCase() === newShipment.resi.toUpperCase(),
    );

    let updatedShipments: Shipment[];
    if (existingIndex >= 0) {
      updatedShipments = [...current.shipments];
      updatedShipments[existingIndex] = newShipment;
    } else {
      updatedShipments = [newShipment, ...current.shipments];
    }

    const saved = await saveCMSData({ ...current, shipments: updatedShipments });
    res.json({ success: true, data: newShipment, all: saved.shipments });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Unknown error";
    res.status(500).json({ success: false, error: message });
  }
});

app.put("/api/shipments/:resi", requireAdmin, async (req: ExpRequest, res: ExpResponse) => {
  try {
    const resiParam = req.params.resi?.toUpperCase();
    const update = req.body as Partial<Shipment>;
    const current = await getCMSData();
    const index = current.shipments.findIndex((s) => s.resi.toUpperCase() === resiParam);

    if (index === -1) {
      return res.status(404).json({ success: false, error: "Shipment not found" });
    }

    const updatedShipment = { ...current.shipments[index], ...update } as Shipment;
    const updatedShipments = [...current.shipments];
    updatedShipments[index] = updatedShipment;

    await saveCMSData({ ...current, shipments: updatedShipments });
    res.json({ success: true, data: updatedShipment });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Unknown error";
    res.status(500).json({ success: false, error: message });
  }
});

app.delete("/api/shipments/:resi", requireAdmin, async (req: ExpRequest, res: ExpResponse) => {
  try {
    const resiParam = req.params.resi?.toUpperCase();
    const current = await getCMSData();
    const filtered = current.shipments.filter((s) => s.resi.toUpperCase() !== resiParam);

    await saveCMSData({ ...current, shipments: filtered });
    res.json({ success: true, deleted: resiParam });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Unknown error";
    res.status(500).json({ success: false, error: message });
  }
});

// ==================== WEB STANDARD FETCH API HANDLER (NITRO / TANSTACK START) ====================

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" },
  });
}

export async function handleFetchApi(request: Request): Promise<Response | null> {
  const url = new URL(request.url);
  if (!url.pathname.startsWith("/api/")) {
    return null;
  }

  try {
    if (url.pathname === "/api/public/track" && request.method === "POST") {
      const result = await searchPublicTracking(await request.json());
      return jsonResponse(result.payload, result.status);
    }

    if (url.pathname === "/api/health" && request.method === "GET") {
      const health = await getHealthStatus();
      const strictParam = url.searchParams.get("strict");
      const strict = strictParam === "1" || strictParam === "true";
      return jsonResponse(health, !strict || health.ready ? 200 : 503);
    }

    if (url.pathname === "/api/auth/login" && request.method === "POST") {
      const result = await handleLoginAttempt(await request.json());
      return jsonResponse(result.payload, result.status);
    }

    if (url.pathname === "/api/auth/me" && request.method === "GET") {
      const actor = await authenticateAuthorization(request.headers.get("authorization"));
      if (actor) {
        return jsonResponse({ authenticated: true, user: actor }, 200);
      }
      return jsonResponse(
        { authenticated: false, error: "Sesi tidak valid atau telah berakhir" },
        401,
      );
    }

    if (url.pathname === "/api/auth/logout" && request.method === "POST") {
      return jsonResponse({ success: true, message: "Logged out" }, 200);
    }

    // Operational Admin routes (ADMIN + OWNER)
    const authHeader = request.headers.get("authorization");
    const ipAddress = getRequestIp(request.headers);

    if (url.pathname === "/api/admin/packages/search" && request.method === "GET") {
      const actor = await authenticateAuthorization(authHeader);
      const perm = checkActorPermission(actor, "ANY_ADMIN");
      if (!perm.allowed) return jsonResponse({ success: false, error: perm.error }, perm.status);

      const resi = url.searchParams.get("resi") ?? "";
      const includeAllHistory =
        url.searchParams.get("includeAllHistory") === "1" ||
        url.searchParams.get("includeAllHistory") === "true";
      try {
        const data = await searchPackagesForAdmin(resi, { includeAllHistory });
        return jsonResponse({ success: true, data }, 200);
      } catch (error: unknown) {
        if (error instanceof AdminPackageSearchInputError) {
          return jsonResponse({ success: false, error: error.message }, 400);
        }
        console.error("Admin package search failed to read the tracking database:", error);
        return jsonResponse(
          {
            success: false,
            error:
              "Gagal membaca database tracking. Pastikan PostgreSQL tersedia dan TRACKING_DATABASE_URL mengarah ke database JASTIPNEW.",
          },
          503,
        );
      }
    }

    if (url.pathname === "/api/admin/packages" && request.method === "GET") {
      const actor = await authenticateAuthorization(authHeader);
      const perm = checkActorPermission(actor, "ANY_ADMIN");
      if (!perm.allowed) return jsonResponse({ success: false, error: perm.error }, perm.status);

      try {
        const data = await filterPackagesForAdmin({
          service: url.searchParams.get("service") ?? undefined,
          from: url.searchParams.get("from") ?? undefined,
          to: url.searchParams.get("to") ?? undefined,
          warehouse: url.searchParams.get("warehouse") ?? undefined,
          status: url.searchParams.get("status") ?? undefined,
          search: url.searchParams.get("search") ?? undefined,
          includeAllHistory:
            url.searchParams.get("includeAllHistory") === "1" ||
            url.searchParams.get("includeAllHistory") === "true",
          ...(url.searchParams.get("all") === "1" || url.searchParams.get("all") === "true"
            ? {}
            : {
                page: Number(url.searchParams.get("page") ?? 1),
                pageSize: Number(url.searchParams.get("pageSize") ?? 8),
              }),
        });
        return jsonResponse({ success: true, data }, 200);
      } catch (error: unknown) {
        console.error("Admin package list failed to read the tracking database:", error);
        return jsonResponse(
          {
            success: false,
            error:
              "Gagal membaca database tracking. Pastikan PostgreSQL tersedia dan TRACKING_DATABASE_URL mengarah ke database JASTIPNEW.",
          },
          503,
        );
      }
    }

    if (url.pathname === "/api/admin/packages/export-log" && request.method === "POST") {
      const actor = await authenticateAuthorization(authHeader);
      const perm = checkActorPermission(actor, "ANY_ADMIN");
      if (!perm.allowed) return jsonResponse({ success: false, error: perm.error }, perm.status);

      const result = await handleExportAuditLog(await request.json(), perm.actor, ipAddress);
      return jsonResponse(result.payload, result.status);
    }

    // OWNER-only routes
    if (url.pathname === "/api/admin/data-sources") {
      const actor = await authenticateAuthorization(authHeader);
      const perm = checkActorPermission(actor, "OWNER");
      if (!perm.allowed) return jsonResponse({ success: false, error: perm.error }, perm.status);

      if (request.method === "GET") {
        const includeArchived =
          url.searchParams.get("includeArchived") === "1" ||
          url.searchParams.get("includeArchived") === "true";
        const sources = await listDataSources(includeArchived);
        return jsonResponse({ success: true, data: sources }, 200);
      }
      if (request.method === "POST") {
        const result = await handleCreateDataSource(await request.json(), perm.actor, ipAddress);
        return jsonResponse(result.payload, result.status);
      }
    }

    const dsActionMatch = url.pathname.match(/^\/api\/admin\/data-sources\/([^/]+)\/(test|sync)$/);
    if (dsActionMatch && request.method === "POST") {
      const actor = await authenticateAuthorization(authHeader);
      const perm = checkActorPermission(actor, "OWNER");
      if (!perm.allowed) return jsonResponse({ success: false, error: perm.error }, perm.status);

      const id = decodeURIComponent(dsActionMatch[1]!);
      const action = dsActionMatch[2]!;
      const result =
        action === "test"
          ? await handleTestDataSource(id, perm.actor, ipAddress)
          : await handleSyncDataSource(id, perm.actor, ipAddress);
      return jsonResponse(result.payload, result.status);
    }

    const dsItemMatch = url.pathname.match(/^\/api\/admin\/data-sources\/([^/]+)$/);
    if (dsItemMatch) {
      const actor = await authenticateAuthorization(authHeader);
      const perm = checkActorPermission(actor, "OWNER");
      if (!perm.allowed) return jsonResponse({ success: false, error: perm.error }, perm.status);

      const id = decodeURIComponent(dsItemMatch[1]!);
      if (request.method === "PUT") {
        const result = await handleUpdateDataSource(
          id,
          await request.json(),
          perm.actor,
          ipAddress,
        );
        return jsonResponse(result.payload, result.status);
      }
      if (request.method === "DELETE") {
        const result = await handleArchiveDataSource(id, perm.actor, ipAddress);
        return jsonResponse(result.payload, result.status);
      }
    }

    if (url.pathname === "/api/admin/settings") {
      const actor = await authenticateAuthorization(authHeader);
      const perm = checkActorPermission(actor, "OWNER");
      if (!perm.allowed) return jsonResponse({ success: false, error: perm.error }, perm.status);

      if (request.method === "GET") {
        const settings = await getOperationalSettings();
        return jsonResponse({ success: true, data: settings }, 200);
      }
      if (request.method === "PUT") {
        const result = await handleUpdateOperationalSettings(
          await request.json(),
          perm.actor,
          ipAddress,
        );
        return jsonResponse(result.payload, result.status);
      }
    }

    if (url.pathname === "/api/admin/audit-logs" && request.method === "GET") {
      const actor = await authenticateAuthorization(authHeader);
      const perm = checkActorPermission(actor, "OWNER");
      if (!perm.allowed) return jsonResponse({ success: false, error: perm.error }, perm.status);

      const limit = Math.min(500, Math.max(1, Number(url.searchParams.get("limit") ?? 100) || 100));
      const action = url.searchParams.get("action")?.trim() || undefined;
      const logs = await listAuditLogs(limit, action);
      return jsonResponse({ success: true, data: logs }, 200);
    }

    // Existing CMS routes
    if (url.pathname === "/api/cms") {
      const actor = await authenticateAuthorization(authHeader);
      if (request.method === "GET") {
        const data = await getCMSData();
        const visibleData = actor ? data : { ...data, shipments: [] };
        return jsonResponse({ success: true, data: visibleData }, 200);
      }

      if (request.method === "PUT") {
        const perm = checkActorPermission(actor, "ANY_ADMIN");
        if (!perm.allowed) return jsonResponse({ success: false, error: perm.error }, perm.status);
        const body = await request.json();
        const saved = await saveCMSData(body);
        return jsonResponse({ success: true, data: saved }, 200);
      }
    }

    if (url.pathname === "/api/cms/reset" && request.method === "POST") {
      const actor = await authenticateAuthorization(authHeader);
      const perm = checkActorPermission(actor, "ANY_ADMIN");
      if (!perm.allowed) return jsonResponse({ success: false, error: perm.error }, perm.status);
      const resetData = await resetCMSDataToDefault();
      return jsonResponse({ success: true, data: resetData }, 200);
    }

    if (url.pathname === "/api/shipments") {
      const actor = await authenticateAuthorization(authHeader);
      const perm = checkActorPermission(actor, "ANY_ADMIN");
      if (!perm.allowed) return jsonResponse({ success: false, error: perm.error }, perm.status);

      if (request.method === "GET") {
        const data = await getCMSData();
        return jsonResponse({ success: true, data: data.shipments || [] }, 200);
      }

      if (request.method === "POST") {
        const newShipment = (await request.json()) as Shipment;
        const current = await getCMSData();
        const existingIndex = current.shipments.findIndex(
          (s) => s.resi.toUpperCase() === newShipment.resi.toUpperCase(),
        );

        let updatedShipments: Shipment[];
        if (existingIndex >= 0) {
          updatedShipments = [...current.shipments];
          updatedShipments[existingIndex] = newShipment;
        } else {
          updatedShipments = [newShipment, ...current.shipments];
        }

        const saved = await saveCMSData({ ...current, shipments: updatedShipments });
        return jsonResponse({ success: true, data: newShipment, all: saved.shipments }, 200);
      }
    }

    const shipmentMatch = url.pathname.match(/^\/api\/shipments\/([^/]+)$/);
    if (shipmentMatch && shipmentMatch[1]) {
      const actor = await authenticateAuthorization(authHeader);
      const perm = checkActorPermission(actor, "ANY_ADMIN");
      if (!perm.allowed) return jsonResponse({ success: false, error: perm.error }, perm.status);

      const resiParam = decodeURIComponent(shipmentMatch[1]).toUpperCase();
      const current = await getCMSData();

      if (request.method === "PUT") {
        const update = (await request.json()) as Partial<Shipment>;
        const index = current.shipments.findIndex((s) => s.resi.toUpperCase() === resiParam);
        if (index === -1) {
          return jsonResponse({ success: false, error: "Not found" }, 404);
        }
        const updated = { ...current.shipments[index], ...update } as Shipment;
        const updatedList = [...current.shipments];
        updatedList[index] = updated;
        await saveCMSData({ ...current, shipments: updatedList });
        return jsonResponse({ success: true, data: updated }, 200);
      }

      if (request.method === "DELETE") {
        const filtered = current.shipments.filter((s) => s.resi.toUpperCase() !== resiParam);
        await saveCMSData({ ...current, shipments: filtered });
        return jsonResponse({ success: true, deleted: resiParam }, 200);
      }
    }

    return jsonResponse({ error: "Endpoint not found" }, 404);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return jsonResponse({ error: message }, 500);
  }
}
