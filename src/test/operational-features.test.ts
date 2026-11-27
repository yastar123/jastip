import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  checkActorPermission,
  createAuthToken,
  handleCreateDataSource,
  handleExportAuditLog,
  handleFetchApi,
} from "@/server/api";
import { listAuditLogs, resetOpsStoreForTest, saveOperationalSettings } from "@/server/ops-store";
import {
  getSearchWindowCutoffIso,
  isOnOrAfterSyncStartDate,
  isWithinSearchWindow,
  normalizePostgresPackageRow,
  parseCsvIntoNormalizedPackages,
  resolvePackageStatus,
  searchPackagesForAdmin,
} from "@/server/package-service";
import {
  resetRateLimitsForTest,
  sanitizeAuditPayload,
  validateGoogleDataSourceUrl,
} from "@/server/security";
import { buildPdfFilename, determinePdfOrientation, sanitizeExportColumns } from "@/lib/pdf-export";
import { DEFAULT_PDF_COLUMN_KEYS } from "@/lib/tracking";

describe("Operational Admin Features & Security", () => {
  beforeEach(() => {
    resetOpsStoreForTest();
    resetRateLimitsForTest();
  });

  afterEach(() => {
    resetOpsStoreForTest();
    resetRateLimitsForTest();
  });

  it("normalizes multi-source records (CSV sheet + PostgreSQL row) into a unified shape", () => {
    const csv = [
      "Nomor Resi,Nama Konsumen,Tanggal Masuk,Jenis Jastip,Berat,Status,Keterangan",
      "PLNSBY-1001,Budi Santoso,2026-11-05,Jastip Pelni,12.5,Diterima Gudang,Kardus besar",
      "PLNSBY-1002,Siti Aminah,06/11/2026,Jastip Pelni,4,Dalam Perjalanan,Fragile",
    ].join("\n");

    const parsed = parseCsvIntoNormalizedPackages(
      csv,
      {
        id: "gs-pelni-surabaya",
        name: "Jastip Pelni Surabaya",
        sourceType: "google_sheets_csv",
        serviceType: "Jastip Pelni",
        warehouseLocation: "Surabaya",
        columnMapping: {},
        syncStartDate: null,
      },
      "2026-09-01",
    );

    expect(parsed.summary.rowsValid).toBe(2);
    expect(parsed.packages[0]).toMatchObject({
      resi: "PLNSBY-1001",
      customerName: "Budi Santoso",
      warehouseLocation: "Surabaya",
      warehouseArrivedAt: "2026-11-05",
      status: "Sudah Diterima di Gudang",
      weight: "12.5",
      notes: "Kardus besar",
    });
    expect(parsed.packages[1]).toMatchObject({
      resi: "PLNSBY-1002",
      warehouseArrivedAt: "2026-11-06",
      status: "Dalam Perjalanan",
    });

    const pgNormalized = normalizePostgresPackageRow(
      {
        resi: "PG-999",
        customer_name: "Andi Wijaya",
        package_number: "PKT-99",
        package_date: "2026-11-05",
        last_updated: "2026-11-10",
        service_type: "Jastip Pesawat",
        route: null,
        last_location: "Manokwari",
        real_weight: "2.5",
        volume_weight: "2.0",
        billable_weight: "2.5",
        total_shipping: "175000",
        all_picked_up: false,
        arrived_at_destination: true,
      },
      [{ name: "Jastip Pesawat", route: "Jakarta → Manokwari" }],
    );

    expect(pgNormalized).toMatchObject({
      resi: "PG-999",
      customerName: "Andi Wijaya",
      route: "Jakarta → Manokwari",
      warehouseLocation: "Manokwari",
      status: "Tiba di Manokwari",
      price: "175000",
    });

    expect(resolvePackageStatus({ rawStatus: "SUDAH_DIAMBIL" }).status).toBe("Sudah Diambil");
    expect(resolvePackageStatus({ rawStatus: "BELUM_DIAMBIL" }).status).toBe("Belum Diambil");
  });

  it("enforces syncStartDate and skips legacy rows before September 2026", () => {
    expect(isOnOrAfterSyncStartDate("2026-08-31", "2026-09-01")).toBe(false);
    expect(isOnOrAfterSyncStartDate("2026-09-01", "2026-09-01")).toBe(true);

    const csv = [
      "Nomor Resi,Nama Konsumen,Tanggal Masuk,Status",
      "OLD-01,Konsumen Lama,2026-08-15,Dalam Perjalanan",
      "NEW-01,Konsumen Baru,2026-09-10,Dalam Perjalanan",
    ].join("\n");

    const parsed = parseCsvIntoNormalizedPackages(
      csv,
      {
        id: "gs-test",
        name: "Sheet Test",
        sourceType: "google_sheets_csv",
        serviceType: "Jastip Pelni",
        warehouseLocation: "Surabaya",
        columnMapping: {},
        syncStartDate: null,
      },
      "2026-09-01",
    );

    expect(parsed.summary.rowsRead).toBe(2);
    expect(parsed.summary.rowsSkippedBeforeStartDate).toBe(1);
    expect(parsed.summary.rowsValid).toBe(1);
    expect(parsed.packages[0]?.resi).toBe("NEW-01");
  });

  it("applies search window months and supports expanding history once", async () => {
    const fixedNow = new Date("2026-11-26T00:00:00Z");
    expect(getSearchWindowCutoffIso(3, fixedNow)).toBe("2026-08-26");
    expect(isWithinSearchWindow("2026-09-15", 3, fixedNow)).toBe(true);
    expect(isWithinSearchWindow("2026-05-01", 3, fixedNow)).toBe(false);

    await saveOperationalSettings({ searchWindowMonths: 3 }, "owner@test.com");
    const { replacePackagesForSource } = await import("@/server/ops-store");
    await replacePackagesForSource("gs-pelni-surabaya", [
      {
        id: "old-1",
        resi: "ARCH-123",
        customerName: "Arsip Lama",
        packageNumber: null,
        serviceType: "Jastip Pelni",
        route: "Surabaya → Manokwari",
        warehouseLocation: "Surabaya",
        warehouseArrivedAt: "2025-12-01",
        lastUpdated: "2025-12-01",
        status: "Sudah Diambil",
        arrivedAtDestination: true,
        pickedUp: true,
        weight: "2",
        realWeight: "2",
        volumeWeight: null,
        billableWeight: "2",
        price: "40000",
        notes: null,
        sourceId: "gs-pelni-surabaya",
        sourceName: "Jastip Pelni Surabaya",
        sourceType: "google_sheets_csv",
        syncedAt: "2026-11-26T00:00:00Z",
      },
    ]);

    const restricted = await searchPackagesForAdmin("ARCH-123", { includeAllHistory: false });
    expect(restricted.results).toHaveLength(0);
    expect(restricted.excludedByWindowCount).toBe(1);

    const expanded = await searchPackagesForAdmin("ARCH-123", { includeAllHistory: true });
    expect(expanded.results).toHaveLength(1);
    expect(expanded.results[0]?.customerName).toBe("Arsip Lama");
  });

  it("displays all ambiguous resi candidates for Admin without silently discarding matches", async () => {
    const { replacePackagesForSource } = await import("@/server/ops-store");
    const today = new Date().toISOString().slice(0, 10);

    await replacePackagesForSource("gs-pelni-surabaya", [
      {
        id: "amb-1",
        resi: "SHARED-777",
        customerName: "Pelanggan Pertama",
        packageNumber: null,
        serviceType: "Jastip Pelni",
        route: "Surabaya → Manokwari",
        warehouseLocation: "Surabaya",
        warehouseArrivedAt: today,
        lastUpdated: today,
        status: "Sudah Diterima di Gudang",
        arrivedAtDestination: false,
        pickedUp: false,
        weight: "3",
        realWeight: "3",
        volumeWeight: null,
        billableWeight: "3",
        price: null,
        notes: null,
        sourceId: "gs-pelni-surabaya",
        sourceName: "Jastip Pelni Surabaya",
        sourceType: "google_sheets_csv",
        syncedAt: new Date().toISOString(),
      },
      {
        id: "amb-2",
        resi: "SHARED-777",
        customerName: "Pelanggan Kedua",
        packageNumber: null,
        serviceType: "Jastip Pelni",
        route: "Surabaya → Manokwari",
        warehouseLocation: "Surabaya",
        warehouseArrivedAt: today,
        lastUpdated: today,
        status: "Sudah Diterima di Gudang",
        arrivedAtDestination: false,
        pickedUp: false,
        weight: "5",
        realWeight: "5",
        volumeWeight: null,
        billableWeight: "5",
        price: null,
        notes: null,
        sourceId: "gs-pelni-surabaya",
        sourceName: "Jastip Pelni Surabaya",
        sourceType: "google_sheets_csv",
        syncedAt: new Date().toISOString(),
      },
    ]);

    const result = await searchPackagesForAdmin("SHARED-777");
    expect(result.isAmbiguous).toBe(true);
    expect(result.results).toHaveLength(2);
    expect(result.distinctCustomers).toEqual(["Pelanggan Pertama", "Pelanggan Kedua"]);
  });

  it("rejects ADMIN role with 403 on OWNER-only endpoints and allows OWNER", async () => {
    const adminPerm = checkActorPermission(
      { email: "staff@jastip.com", name: "Staff", role: "ADMIN" },
      "OWNER",
    );
    expect(adminPerm.allowed).toBe(false);
    if (!adminPerm.allowed) expect(adminPerm.status).toBe(403);

    const ownerPerm = checkActorPermission(
      { email: "owner@jastip.com", name: "Owner", role: "OWNER" },
      "OWNER",
    );
    expect(ownerPerm.allowed).toBe(true);

    // Full handleFetchApi route guard verification
    const prevSecret = process.env.SESSION_SECRET;
    const prevUsers = process.env.ADMIN_USERS;
    const prevEmail = process.env.ADMIN_EMAIL;
    const prevPassword = process.env.ADMIN_PASSWORD;

    process.env.SESSION_SECRET = "test_secret_key_for_rbac_verification_123456";
    process.env.ADMIN_EMAIL = "owner@jastipanggunjaya.com";
    process.env.ADMIN_PASSWORD = "ownerpassword123";
    process.env.ADMIN_USERS = "staff@jastipanggunjaya.com|staffpassword123|ADMIN|Staff Gudang";

    try {
      const staffToken = createAuthToken(
        { email: "staff@jastipanggunjaya.com", name: "Staff Gudang", role: "ADMIN" },
        process.env.SESSION_SECRET,
      );
      const ownerToken = createAuthToken(
        { email: "owner@jastipanggunjaya.com", name: "Owner", role: "OWNER" },
        process.env.SESSION_SECRET,
      );

      const staffRes = await handleFetchApi(
        new Request("http://localhost/api/admin/data-sources", {
          headers: { Authorization: `Bearer ${staffToken}` },
        }),
      );
      expect(staffRes?.status).toBe(403);

      const ownerRes = await handleFetchApi(
        new Request("http://localhost/api/admin/data-sources", {
          headers: { Authorization: `Bearer ${ownerToken}` },
        }),
      );
      expect(ownerRes?.status).toBe(200);
    } finally {
      process.env.SESSION_SECRET = prevSecret;
      process.env.ADMIN_USERS = prevUsers;
      process.env.ADMIN_EMAIL = prevEmail;
      process.env.ADMIN_PASSWORD = prevPassword;
    }
  });

  it("blocks SSRF / non-Google / private IP URLs while allowing valid Google Sheets/Drive/Script URLs", () => {
    expect(validateGoogleDataSourceUrl("http://docs.google.com/spreadsheets/d/abc").valid).toBe(
      false,
    );
    expect(validateGoogleDataSourceUrl("https://127.0.0.1:5433/secret").valid).toBe(false);
    expect(validateGoogleDataSourceUrl("https://169.254.169.254/latest/meta-data").valid).toBe(
      false,
    );
    expect(validateGoogleDataSourceUrl("https://localhost/admin").valid).toBe(false);
    expect(validateGoogleDataSourceUrl("https://evil.example.com/sheet.csv").valid).toBe(false);

    const validSheet = validateGoogleDataSourceUrl(
      "https://docs.google.com/spreadsheets/d/1ItA4AiUPjwZqlFHUFG2l_rcgqwgKaPau/edit?gid=196862560#gid=196862560",
    );
    expect(validSheet.valid).toBe(true);
    if (validSheet.valid) {
      expect(validSheet.spreadsheetId).toBe("1ItA4AiUPjwZqlFHUFG2l_rcgqwgKaPau");
      expect(validSheet.sheetGid).toBe("196862560");
    }

    expect(
      validateGoogleDataSourceUrl("https://script.google.com/macros/s/AKfycbxTest/exec").valid,
    ).toBe(true);
  });

  it("never includes internal price column in PDF export by default and picks proper A4 orientation", () => {
    expect(DEFAULT_PDF_COLUMN_KEYS).not.toContain("price");
    expect(sanitizeExportColumns(["customerName", "resi", "price"], false)).toEqual([
      "customerName",
      "resi",
    ]);
    expect(sanitizeExportColumns(["customerName", "resi", "price"], true)).toEqual([
      "customerName",
      "resi",
      "price",
    ]);

    expect(determinePdfOrientation(2, "auto")).toBe("portrait");
    expect(determinePdfOrientation(5, "auto")).toBe("portrait");
    expect(determinePdfOrientation(6, "auto")).toBe("landscape");
    expect(determinePdfOrientation(2, "landscape")).toBe("landscape");

    expect(buildPdfFilename("Jastip Pelni", "2026-11-05", "2026-11-06")).toBe(
      "Jastip-Pelni_2026-11-05_sd_2026-11-06.pdf",
    );
  });

  it("records audit logs for data source mutations and PDF exports with masked secrets", async () => {
    const owner = { email: "owner@jastip.com", name: "Owner", role: "OWNER" as const };
    const createRes = await handleCreateDataSource(
      {
        name: "Pelni Surabaya Test",
        serviceType: "Jastip Pelni",
        warehouseLocation: "Surabaya",
        sourceType: "apps_script",
        sourceUrl: "https://script.google.com/macros/s/AKfycbTestUrl/exec",
        secretToken: "super-secret-apps-script-token",
      },
      owner,
      "203.0.113.10",
    );
    expect(createRes.status).toBe(201);

    const admin = { email: "staff@jastip.com", name: "Staff", role: "ADMIN" as const };
    const exportRes = await handleExportAuditLog(
      {
        service: "Jastip Pelni",
        from: "2026-11-05",
        to: "2026-11-06",
        rowCount: 15,
        columns: ["customerName", "resi"],
        includesInternal: false,
        orientation: "portrait",
        filename: "Jastip-Pelni_2026-11-05_sd_2026-11-06.pdf",
      },
      admin,
      "203.0.113.20",
    );
    expect(exportRes.status).toBe(200);

    const logs = await listAuditLogs(10);
    expect(logs.length).toBeGreaterThanOrEqual(2);
    expect(logs[0]?.action).toBe("EXPORT_PDF");
    expect(logs[1]?.action).toBe("CREATE_DATA_SOURCE");

    const sanitized = sanitizeAuditPayload({ secretToken: "abc123", name: "Test" });
    expect(sanitized?.secretToken).toBe("••••••••");
    expect(sanitized?.name).toBe("Test");
  });
});
