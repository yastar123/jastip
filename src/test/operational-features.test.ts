import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  checkActorPermission,
  createAuthToken,
  handleCreateDataSource,
  handleExportAuditLog,
  handleFetchApi,
} from "@/server/api";
import {
  findCachedPackagesByName,
  findCachedPackagesByResi,
  createDataSource,
  getOperationalSettings,
  listAuditLogs,
  registerOpsPoolResolver,
  replacePackagesForSource,
  resetOpsStoreForTest,
  saveOperationalSettings,
} from "@/server/ops-store";
import {
  getSearchWindowCutoffIso,
  getEffectiveSyncStartDate,
  getSyncIntervalMinutes,
  detectColumnIndexes,
  isOnOrAfterSyncStartDate,
  isWithinSearchWindow,
  normalizeDateIso,
  normalizeWeightToKg,
  normalizePostgresPackageRow,
  parseDateWithoutYear,
  parseCsvIntoNormalizedPackages,
  filterPackagesForAdmin,
  resolvePackageStatus,
  searchPackagesForAdmin,
  syncActiveDataSources,
  syncDataSourceById,
  unifiedPublicSearchByName,
  unifiedPublicSearchByResi,
  toPublicTrackingResult,
} from "@/server/package-service";
import { type PublicPackageQuery, type PublicPackageRow } from "@/server/db";
import {
  resetRateLimitsForTest,
  sanitizeAuditPayload,
  validateGoogleDataSourceUrl,
} from "@/server/security";
import { buildPdfFilename, determinePdfOrientation, sanitizeExportColumns } from "@/lib/pdf-export";
import { normalizePackageSearchInput, parseGroupPackageIds } from "@/lib/package-search-input";
import { DEFAULT_PDF_COLUMN_KEYS, type NormalizedPackage } from "@/lib/tracking";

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
      "PLNSBY-1001,Budi Santoso,2026-11-05,Jasip Hemat,12.5,Diterima Gudang,Kardus besar",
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
      serviceType: "Jastip Pelni",
      status: "Sudah Diterima di Gudang",
      arrivedAtDestination: false,
      weight: "12.5",
      notes: "Kardus besar",
    });

    expect(parsed.packages[1]).toMatchObject({
      resi: "PLNSBY-1002",
      warehouseArrivedAt: "2026-11-06",
      status: "Sudah Diterima di Gudang",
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

  it("normalizes configured Sheet weight units to kilograms while retaining the legacy unset value", () => {
    expect(normalizeWeightToKg("275", "gram")).toBe("0.275");
    expect(normalizeWeightToKg("0,098", "kg")).toBe("0.098");
    expect(normalizeWeightToKg("0.5", "auto")).toBe("0.5");
    expect(normalizeWeightToKg("650", "auto")).toBe("0.65");
    expect(normalizeWeightToKg("not a weight", "kg")).toBeNull();

    const parseWeight = (weight: string, weightUnit?: "gram" | "kg" | "auto") =>
      parseCsvIntoNormalizedPackages(
        `No Resi,Berat\nWEIGHT-1,"${weight}"`,
        {
          id: "weight-source",
          name: "Weight Source",
          sourceType: "google_sheets_csv",
          serviceType: "Jastip Pelni",
          warehouseLocation: "Surabaya",
          columnMapping: {},
          syncStartDate: null,
          ...(weightUnit ? { weightUnit } : {}),
        },
        null,
      ).packages[0];

    expect(parseWeight("275", "gram")?.weight).toBe("0.275");
    expect(parseWeight("0,098", "kg")?.weight).toBe("0.098");
    expect(parseWeight("0.5", "auto")?.weight).toBe("0.5");
    expect(parseWeight("650", "auto")?.weight).toBe("0.65");
    expect(parseWeight("275")?.weight).toBe("275");
    expect(parseWeight("2 kg")?.weight).toBe("2 kg");
    expect(parseWeight("not a weight")?.weight).toBeNull();
  });

  it("detects Manokwari and Surabaya sheet headers without mistaking Nama Jastip for a customer", () => {
    const manokwariHeaders = [
      "Tgl Masuk",
      "No Resi",
      "No.",
      "Nama Jastip",
      "Penerima",
      "Berat Barang",
      "P/L/T",
    ];
    const manokwariIndexes = detectColumnIndexes(manokwariHeaders);
    expect(manokwariIndexes.warehouseArrivedAt).toBe(0);
    expect(manokwariIndexes.resi).toBe(1);
    expect(manokwariIndexes.customerName).toBe(4);
    expect(manokwariIndexes.weight).toBe(5);

    const manokwariCsv = [
      "File Manokwari",
      manokwariHeaders.join(","),
      ",,,,Sub-header,,",
      "",
      "",
      "05/11/2026,PLN-001,1,ANGGUN,Siti Aminah,2 kg,",
      "06/11/2026,,2,ANGGUN,Tanpa Resi,3 kg,",
    ].join("\n");
    const manokwariParsed = parseCsvIntoNormalizedPackages(
      manokwariCsv,
      {
        id: "manokwari",
        name: "Manokwari",
        sourceType: "google_sheets_csv",
        serviceType: "Jastip Pelni",
        warehouseLocation: "Manokwari",
        columnMapping: {},
        syncStartDate: null,
      },
      null,
    );
    expect(manokwariParsed.packages).toHaveLength(1);
    expect(manokwariParsed.packages[0]).toMatchObject({
      resi: "PLN-001",
      customerName: "Siti Aminah",
      warehouseArrivedAt: "2026-11-05",
      weight: "2 kg",
    });
    expect(manokwariParsed.summary.rowsSkipped).toBeGreaterThanOrEqual(1);

    const surabayaHeaders = [
      "Tanggal Masuk",
      "No Resi",
      "Nama Konsumen",
      "Berat (gram)",
      "P/L/T",
      "Jenis Packing",
      "Nama Kapal",
      "ETD",
      "NOMOR PAKET",
    ];
    const surabayaIndexes = detectColumnIndexes(surabayaHeaders);
    expect(surabayaIndexes.warehouseArrivedAt).toBe(0);
    expect(surabayaIndexes.customerName).toBe(2);
    expect(surabayaIndexes.weight).toBe(3);

    const surabayaParsed = parseCsvIntoNormalizedPackages(
      [
        "Judul Surabaya",
        "Informasi tab",
        surabayaHeaders.join(","),
        "21-11-2026,SBY-001,Budi Santoso,1500,,,,,",
      ].join("\n"),
      {
        id: "surabaya",
        name: "Surabaya",
        sourceType: "google_sheets_csv",
        serviceType: "Jastip Pelni",
        warehouseLocation: "Surabaya",
        columnMapping: {},
        syncStartDate: null,
      },
      null,
    );
    expect(surabayaParsed.packages[0]).toMatchObject({
      resi: "SBY-001",
      customerName: "Budi Santoso",
      warehouseArrivedAt: "2026-11-21",
      weight: "1500",
    });
  });

  it("skips placeholder resis and trims repeated whitespace without changing weight", () => {
    expect(detectColumnIndexes(["No Resi", "Nama Konsumen", "Berat"])).toMatchObject({
      customerName: 1,
      weight: 2,
    });
    const parsed = parseCsvIntoNormalizedPackages(
      [
        "No Resi,Nama Konsumen,Berat",
        "PRIBADI,Ignore One,1",
        "GOJEK,Ignore Two,2",
        "RESI TIDAK JELAS,Ignore Three,3",
        "TIDAK JELAS,Ignore Four,4",
        "-,Ignore Five,5",
        "VALID-001,  Budi   Santoso  ,1.5",
        "VALID-002,12345,250",
      ].join("\n"),
      {
        id: "placeholders",
        name: "Placeholders",
        sourceType: "google_sheets_csv",
        serviceType: "Jastip Pelni",
        warehouseLocation: "Surabaya",
        columnMapping: {},
        syncStartDate: null,
      },
      null,
    );

    expect(parsed.summary.rowsSkipped).toBe(5);
    expect(parsed.packages).toHaveLength(2);
    expect(parsed.packages.map((pkg) => [pkg.customerName, pkg.weight])).toEqual([
      ["Budi Santoso", "1.5"],
      ["12345", "250"],
    ]);
  });

  it("resolves yearless Indonesian and English sheet dates across a year boundary", () => {
    expect(normalizeDateIso("9-Apr")).toBeNull();
    expect(normalizeDateIso("9-Mei")).toBeNull();
    expect(parseDateWithoutYear("9-Apr")).toEqual({ day: 9, month: 4 });
    expect(parseDateWithoutYear("9 Mei")).toEqual({ day: 9, month: 5 });
    expect(parseDateWithoutYear("9/4")).toEqual({ day: 9, month: 4 });

    const parsed = parseCsvIntoNormalizedPackages(
      [
        "No Resi,Nama Konsumen,Tgl Masuk",
        "APR,April,9-Apr",
        "MEI,Mei,9-Mei",
        "AUG,August,9-Aug",
        "AGU,Agustus,10-Agu",
        "OCT,October,9-Oct",
        "OKT,Oktober,10-Okt",
        "DES,Desember,31-Des",
        "JAN,Januari,1-Jan",
        "EXPLICIT,Tanggal Penuh,2026-10-15",
        "NOV,November,5-Nov",
      ].join("\n"),
      {
        id: "yearless-dates",
        name: "Yearless Dates",
        sourceType: "google_sheets_csv",
        serviceType: "Jastip Pelni",
        warehouseLocation: "Surabaya",
        columnMapping: {},
        syncStartDate: null,
      },
      null,
      "2026-12-03T00:00:00.000Z",
      new Date("2026-12-03T00:00:00.000Z"),
    );

    expect(parsed.packages.map((pkg) => pkg.warehouseArrivedAt)).toEqual([
      "2025-04-09",
      "2025-05-09",
      "2025-08-09",
      "2025-08-10",
      "2025-10-09",
      "2025-10-10",
      "2025-12-31",
      "2026-01-01",
      "2026-10-15",
      "2026-11-05",
    ]);
  });

  it("keeps the inferred year across small out-of-order sheet dates", () => {
    const dateSequences = [
      {
        input: ["5-Nov", "29-Nov", "3-Des", "29-Nov"],
        expected: ["2026-11-05", "2026-11-29", "2026-12-03", "2026-11-29"],
      },
      {
        input: ["28-Mei", "29-Mei", "28-Mei", "29-Mei"],
        expected: ["2026-05-28", "2026-05-29", "2026-05-28", "2026-05-29"],
      },
    ];

    for (const { input, expected } of dateSequences) {
      const parsed = parseCsvIntoNormalizedPackages(
        [
          "No Resi,Nama Konsumen,Tgl Masuk",
          ...input.map((date, index) => `RESI-${index + 1},Customer ${index + 1},${date}`),
        ].join("\n"),
        {
          id: "out-of-order-dates",
          name: "Out of Order Dates",
          sourceType: "google_sheets_csv",
          serviceType: "Jastip Pelni",
          warehouseLocation: "Surabaya",
          columnMapping: {},
          syncStartDate: null,
        },
        null,
        "2026-12-03T00:00:00.000Z",
        new Date("2026-12-03T00:00:00.000Z"),
      );

      expect(parsed.packages.map((pkg) => pkg.warehouseArrivedAt)).toEqual(expected);
    }
  });

  it("warns when more than five percent of resi rows lack a determinable date", () => {
    const csv = [
      "No Resi,Nama Konsumen,Tgl Masuk",
      ...Array.from(
        { length: 20 },
        (_, index) => `RESI-${index + 1},Customer ${index + 1},${index < 2 ? "" : "2026-11-01"}`,
      ),
    ].join("\n");
    const parsed = parseCsvIntoNormalizedPackages(
      csv,
      {
        id: "missing-dates",
        name: "Missing Dates",
        sourceType: "google_sheets_csv",
        serviceType: "Jastip Pelni",
        warehouseLocation: "Surabaya",
        columnMapping: {},
        syncStartDate: null,
      },
      null,
      "2026-12-03T00:00:00.000Z",
      new Date("2026-12-03T00:00:00.000Z"),
    );

    expect(parsed.packages).toHaveLength(20);
    expect(parsed.packages.filter((pkg) => pkg.warehouseArrivedAt === null)).toHaveLength(2);
    expect(parsed.summary.message).toContain("2 dari 20 baris ber-resi");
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

  it("uses the later two-month sync cutoff with an injected current date", () => {
    const now = new Date("2026-12-03T12:00:00.000Z");
    const effectiveStart = getEffectiveSyncStartDate(null, "2026-09-01", 2, now);
    expect(effectiveStart).toBe("2026-10-03");

    const parsed = parseCsvIntoNormalizedPackages(
      [
        "No Resi,Nama Konsumen,Tanggal Masuk",
        "OLD-01,Konsumen Lama,2026-10-02",
        "NEW-01,Konsumen Baru,2026-10-03",
        "NO-DATE,Konsumen Tanpa Tanggal,",
      ].join("\n"),
      {
        id: "rolling-window",
        name: "Rolling Window",
        sourceType: "google_sheets_csv",
        serviceType: "Jastip Pelni",
        warehouseLocation: "Surabaya",
        columnMapping: {},
        syncStartDate: null,
      },
      effectiveStart,
    );

    expect(parsed.summary.rowsSkippedBeforeStartDate).toBe(1);
    expect(parsed.packages.map((pkg) => pkg.resi)).toEqual(["NEW-01", "NO-DATE"]);
  });

  it("searches the tracking database as the source of truth and can include all history", async () => {
    const fixedNow = new Date("2026-11-26T00:00:00Z");
    expect(getSearchWindowCutoffIso(3, fixedNow)).toBe("2026-08-26");
    expect(isWithinSearchWindow("2026-09-15", 3, fixedNow)).toBe(true);
    expect(isWithinSearchWindow("2026-05-01", 3, fixedNow)).toBe(false);

    await saveOperationalSettings({ searchWindowMonths: 3 }, "owner@test.com");
    const row: PublicPackageRow = {
      resi: "ARCH-123",
      customer_name: "Arsip Database",
      package_number: "PKT-123",
      package_date: "2025-12-01",
      last_updated: "2025-12-01",
      service_type: "Jastip Pelni",
      route: "Surabaya → Manokwari",
      last_location: "Manokwari",
      real_weight: "2",
      volume_weight: null,
      billable_weight: "2",
      total_shipping: "40000",
      all_picked_up: true,
      arrived_at_destination: true,
    };
    let queryValues: string[] = [];
    const query: PublicPackageQuery = async (_text, values) => {
      queryValues = values;
      return { rows: [row] };
    };

    const restricted = await searchPackagesForAdmin(
      "ARCH-123",
      { includeAllHistory: false },
      query,
    );
    expect(restricted.results).toHaveLength(0);
    expect(restricted.excludedByWindowCount).toBe(1);

    const expanded = await searchPackagesForAdmin("ARCH-123", { includeAllHistory: true }, query);
    expect(expanded.results).toHaveLength(1);
    expect(expanded.results[0]?.customerName).toBe("Arsip Database");
    expect(expanded.results[0]?.sourceType).toBe("postgres_tracking");
    expect(queryValues).toEqual(["ARCH-123"]);
  });

  it("searches admin identifiers in exact columns before trying a suffix", async () => {
    const barcodeRow: PublicPackageRow = {
      record_id: "barcode-row",
      resi: "RESI-FULL-12345",
      customer_name: "Barcode Customer",
      package_number: "PKT-123",
      package_date: "2026-12-02",
      last_updated: "2026-12-03",
      service_type: "Jastip Pelni",
      route: "Surabaya → Manokwari",
      last_location: "Surabaya",
      real_weight: "1",
      volume_weight: null,
      billable_weight: "1",
      total_shipping: null,
      all_picked_up: false,
      arrived_at_destination: false,
    };
    const query: PublicPackageQuery = async (text, values) => {
      expect(values).toEqual(["JAJ-20261202-001"]);
      expect(text).toContain("to_jsonb(packages)->>'resi_number'");
      expect(text).toContain("to_jsonb(packages)->>'barcode'");
      expect(text).toContain("to_jsonb(packages)->>'package_number'");
      return { rows: [barcodeRow] };
    };

    const result = await searchPackagesForAdmin("JAJ-20261202-001", {}, query);
    expect(result.matchType).toBe("exact");
    expect(result.results).toHaveLength(1);
    expect(result.results[0]?.resi).toBe("RESI-FULL-12345");
  });

  it("returns suffix candidates only when no exact admin identifier matches", async () => {
    const rows: PublicPackageRow[] = ["Resi Satu", "Resi Dua"].map((customer_name, index) => ({
      record_id: `suffix-${index}`,
      resi: `${index === 0 ? "RESI-A-" : "RESI-B-"}12345`,
      customer_name,
      package_number: null,
      package_date: "2026-12-02",
      last_updated: "2026-12-03",
      service_type: "Jastip Pelni",
      route: "Surabaya → Manokwari",
      last_location: "Surabaya",
      real_weight: "1",
      volume_weight: null,
      billable_weight: "1",
      total_shipping: null,
      all_picked_up: false,
      arrived_at_destination: false,
    }));
    const query: PublicPackageQuery = async (text, values) => {
      expect(values).toEqual(["12345"]);
      return { rows: text.includes("RIGHT(UPPER(BTRIM") ? rows : [] };
    };

    const result = await searchPackagesForAdmin("12345", {}, query);
    expect(result.matchType).toBe("suffix");
    expect(result.results.map((pkg) => pkg.resi)).toEqual(["RESI-A-12345", "RESI-B-12345"]);
    expect(result.distinctCustomers).toEqual(["Resi Satu", "Resi Dua"]);

    const oneCandidateQuery: PublicPackageQuery = async (text) => ({
      rows: text.includes("RIGHT(UPPER(BTRIM") ? rows.slice(0, 1) : [],
    });
    const oneCandidate = await searchPackagesForAdmin("12345", {}, oneCandidateQuery);
    expect(oneCandidate.matchType).toBe("suffix");
    expect(oneCandidate.results).toHaveLength(1);

    resetOpsStoreForTest();
    const cacheSource = await createDataSource({
      name: "Suffix cache source",
      serviceType: "Jastip Pelni",
      warehouseLocation: "Surabaya",
      sourceType: "google_sheets_csv",
      sourceUrl: "https://example.test/sheet.csv",
      isActive: true,
    });
    await replacePackagesForSource(cacheSource.id, [
      {
        id: "cache-suffix",
        resi: "CACHE-X-12345",
        customerName: "Pelanggan Cache",
        packageNumber: null,
        serviceType: "Jastip Pelni",
        route: null,
        warehouseLocation: "Surabaya",
        warehouseArrivedAt: "2026-12-02",
        lastUpdated: "2026-12-02",
        status: "Sudah Diterima di Gudang",
        arrivedAtDestination: false,
        pickedUp: false,
        weight: null,
        realWeight: null,
        volumeWeight: null,
        billableWeight: null,
        price: null,
        notes: null,
        sourceId: cacheSource.id,
        sourceName: cacheSource.name,
        sourceType: "google_sheets_csv",
        syncedAt: "2026-12-03T00:00:00.000Z",
      },
    ]);
    const withCache = await searchPackagesForAdmin("12345", {}, async (text) => ({
      rows: text.includes("RIGHT(UPPER(BTRIM") ? [] : [],
    }));
    expect(withCache.results.map((pkg) => pkg.resi)).toContain("CACHE-X-12345");
  });

  it("normalizes scanner input and rejects short searches", async () => {
    const valuesSeen: unknown[][] = [];
    const query: PublicPackageQuery = async (_text, values) => {
      valuesSeen.push(values);
      return { rows: [] };
    };

    await expect(searchPackagesForAdmin("1234", {}, query)).rejects.toThrow("minimal 5 karakter");

    const result = await searchPackagesForAdmin("  ab12c\r\n", {}, query);
    expect(result.matchType).toBe("suffix");
    expect(valuesSeen).toEqual([["AB12C"], ["AB12C"]]);
  });

  it("searches all valid unique tracking IDs from group QR codes and sorts the results", async () => {
    const rows: PublicPackageRow[] = [
      ["42", "Zara", "GROUP-42"],
      ["7", "Andi", "GROUP-7"],
      ["15", "2 Budi", "GROUP-15"],
    ].map(([record_id, customer_name, resi]) => ({
      record_id,
      resi,
      customer_name,
      package_number: null,
      package_date: "2026-12-02",
      last_updated: "2026-12-03",
      service_type: "Jastip Pelni",
      route: "Surabaya → Manokwari",
      last_location: "Surabaya",
      real_weight: "1",
      volume_weight: null,
      billable_weight: "1",
      total_shipping: null,
      all_picked_up: false,
      arrived_at_destination: false,
    }));
    const query: PublicPackageQuery = async (text, values) => {
      expect(text).toContain("id = ANY($1::int[])");
      expect(values).toEqual([[42, 7, 15]]);
      return { rows };
    };

    const result = await searchPackagesForAdmin(
      " jaj-grup-42-7-42-invalid-0-15\r\n ",
      { includeAllHistory: true },
      query,
    );
    expect(result.matchType).toBe("group");
    expect(result.results.map((pkg) => pkg.customerName)).toEqual(["2 Budi", "Andi", "Zara"]);
    expect(result.groupInfo).toEqual({
      requestedCount: 3,
      foundCount: 3,
      missingIds: [],
      truncated: false,
    });
  });

  it("reports missing group IDs and truncates groups above 200 unique IDs", async () => {
    const foundRows: PublicPackageRow[] = ["2", "10"].map((record_id) => ({
      record_id,
      resi: `GROUP-${record_id}`,
      customer_name: `Customer ${record_id}`,
      package_number: null,
      package_date: "2026-12-02",
      last_updated: "2026-12-03",
      service_type: "Jastip Pelni",
      route: "Surabaya → Manokwari",
      last_location: "Surabaya",
      real_weight: null,
      volume_weight: null,
      billable_weight: null,
      total_shipping: null,
      all_picked_up: false,
      arrived_at_destination: false,
    }));
    const partialQuery: PublicPackageQuery = async (_text, values) => {
      expect(values).toEqual([[2, 3, 10]]);
      return { rows: foundRows };
    };
    const partial = await searchPackagesForAdmin(
      "JAJ-GRUP-2-3-10",
      { includeAllHistory: true },
      partialQuery,
    );
    expect(partial.groupInfo).toEqual({
      requestedCount: 3,
      foundCount: 2,
      missingIds: [3],
      truncated: false,
    });

    const groupCode = `JAJ-GRUP-${Array.from({ length: 201 }, (_, index) => index + 1).join("-")}`;
    const truncated = await searchPackagesForAdmin(
      groupCode,
      { includeAllHistory: true },
      async (_text, values) => {
        expect(values[0] as number[]).toHaveLength(200);
        return { rows: [] };
      },
    );
    expect(truncated.groupInfo).toMatchObject({
      requestedCount: 200,
      foundCount: 0,
      truncated: true,
    });
    expect(truncated.message).toBe("Paket dalam grup ini tidak ditemukan di database tracking.");
  });

  it("validates group QR length and requires at least one valid positive integer ID", async () => {
    expect(() => normalizePackageSearchInput("JAJ-GRUP-ABC-0-02.5")).toThrow(
      "Kode grup tidak berisi ID paket yang valid.",
    );
    const thousandCharacters = `JAJ-GRUP-1${"-X".repeat(495)}`;
    expect(thousandCharacters).toHaveLength(1000);
    expect(normalizePackageSearchInput(thousandCharacters)).toBe(thousandCharacters);
    expect(() => normalizePackageSearchInput(`RESI-${"A".repeat(60)}`)).toThrow("5–64 karakter");
    expect(parseGroupPackageIds("JAJ-GRUP-3-3-ABC-0")).toEqual({
      ids: [3],
      truncated: false,
    });
    await expect(searchPackagesForAdmin("JAJ-GRUP-ABC-0-02.5")).rejects.toThrow(
      "Kode grup tidak berisi ID paket yang valid.",
    );
  });

  it("keeps public resi lookup exact and protects admin search without a session", async () => {
    const query: PublicPackageQuery = async (text, values) => {
      expect(values).toEqual(["12345"]);
      expect(text).not.toContain("RIGHT(");
      return { rows: [] };
    };
    await expect(unifiedPublicSearchByResi("12345", query)).resolves.toBeNull();
    await expect(
      unifiedPublicSearchByResi(
        "JAJ-GRUP-1-2",
        async (text, values) => {
          expect(values).toEqual(["JAJ-GRUP-1-2"]);
          expect(text).not.toContain("id = ANY");
          return { rows: [] };
        },
        async () => false,
      ),
    ).resolves.toBeNull();

    const response = await handleFetchApi(
      new Request("http://localhost/api/admin/packages/search?resi=12345"),
    );
    expect(response?.status).toBe(401);
  });

  it("sorts admin packages by customer name before pagination", async () => {
    const rows: PublicPackageRow[] = [
      ["10 Pelanggan", "SORT-10"],
      ["andi", "SORT-ANDI-OLD"],
      ["Andi", "SORT-ANDI-NEW"],
      ["2 Pelanggan", "SORT-2"],
    ].map(([customer_name, resi], index) => ({
      record_id: `sort-${index}`,
      resi,
      customer_name,
      package_number: null,
      package_date: `2026-12-0${index + 1}`,
      last_updated: `2026-12-0${index + 1}`,
      service_type: "Jastip Pelni",
      route: "Surabaya → Manokwari",
      last_location: "Surabaya",
      real_weight: null,
      volume_weight: null,
      billable_weight: null,
      total_shipping: null,
      all_picked_up: false,
      arrived_at_destination: false,
    }));
    const query: PublicPackageQuery = async () => ({ rows });
    const result = await filterPackagesForAdmin(
      { includeAllHistory: true, page: 1, pageSize: 2 },
      query,
    );
    expect(result.packages.map((pkg) => pkg.resi)).toEqual(["SORT-2", "SORT-10"]);
    expect(result.total).toBe(4);
  });

  it("keeps unpicked packages outside the window while filtering picked-up history", async () => {
    await saveOperationalSettings(
      { searchWindowMonths: 2, applySearchWindowToPublic: true },
      "owner@test.com",
    );
    const dateMonthsAgo = (months: number) => {
      const current = new Date();
      return new Date(Date.UTC(current.getUTCFullYear(), current.getUTCMonth() - months, 1))
        .toISOString()
        .slice(0, 10);
    };
    const rows: PublicPackageRow[] = [
      {
        resi: "UNPICKED-OLD",
        customer_name: "Window Customer",
        package_number: null,
        package_date: dateMonthsAgo(6),
        last_updated: dateMonthsAgo(6),
        service_type: "Jastip Pelni",
        route: null,
        last_location: "Surabaya",
        real_weight: "2",
        volume_weight: null,
        billable_weight: "2",
        total_shipping: "10000",
        all_picked_up: false,
        arrived_at_destination: false,
      },
      {
        resi: "PICKED-OLD",
        customer_name: "Window Customer",
        package_number: null,
        package_date: dateMonthsAgo(6),
        last_updated: dateMonthsAgo(6),
        service_type: "Jastip Pelni",
        route: null,
        last_location: "Manokwari",
        real_weight: "2",
        volume_weight: null,
        billable_weight: "2",
        total_shipping: "10000",
        all_picked_up: true,
        arrived_at_destination: true,
      },
      {
        resi: "PICKED-RECENT",
        customer_name: "Window Customer",
        package_number: null,
        package_date: dateMonthsAgo(1),
        last_updated: dateMonthsAgo(1),
        service_type: "Jastip Pelni",
        route: null,
        last_location: "Manokwari",
        real_weight: "2",
        volume_weight: null,
        billable_weight: "2",
        total_shipping: "10000",
        all_picked_up: true,
        arrived_at_destination: true,
      },
    ];
    const query: PublicPackageQuery = async (_text, values) => ({
      rows:
        values.length === 0 || values[0] === "Window Customer"
          ? rows
          : rows.filter((row) => row.resi === values[0]),
    });

    const nameResults = await unifiedPublicSearchByName("Window Customer", query, async () => [
      "PICKED-OLD",
      "PICKED-RECENT",
    ]);
    expect(nameResults.map((pkg) => pkg.resi)).toEqual(["UNPICKED-OLD", "PICKED-RECENT"]);
    expect(nameResults[0]).toMatchObject({
      customerName: null,
      realWeight: null,
      totalShipping: null,
      status: "Dalam Perjalanan",
    });
    await expect(unifiedPublicSearchByResi("PICKED-OLD", query, async () => false)).resolves.toBe(
      null,
    );
    await expect(
      unifiedPublicSearchByResi("UNPICKED-OLD", query, async () => false),
    ).resolves.toMatchObject({ resi: "UNPICKED-OLD", status: "Dalam Perjalanan" });
    await expect(
      unifiedPublicSearchByResi("PICKED-RECENT", query, async () => false),
    ).resolves.toMatchObject({ resi: "PICKED-RECENT", status: "Sudah Diambil" });

    const adminSearch = await searchPackagesForAdmin("UNPICKED-OLD", {}, query);
    expect(adminSearch.results.map((pkg) => pkg.resi)).toEqual(["UNPICKED-OLD"]);
    const adminFilter = await filterPackagesForAdmin({}, query);
    expect(adminFilter.packages.map((pkg) => pkg.resi).sort()).toEqual([
      "PICKED-RECENT",
      "UNPICKED-OLD",
    ]);

    await saveOperationalSettings({ applySearchWindowToPublic: false }, "owner@test.com");
    await expect(
      unifiedPublicSearchByResi("PICKED-OLD", query, async () => false),
    ).resolves.toMatchObject({ resi: "PICKED-OLD", status: "Sudah Diambil" });
  });

  it("queries matching active cache rows and preserves exact-name fallback matching", async () => {
    const activePackage: NormalizedPackage = {
      id: "cache:active",
      resi: "CACHE-001",
      customerName: "Budi   Santoso",
      packageNumber: null,
      serviceType: "Jastip Pelni",
      route: "Surabaya → Manokwari",
      warehouseLocation: "Surabaya",
      warehouseArrivedAt: "2026-11-01",
      lastUpdated: "2026-11-01",
      status: "Dalam Perjalanan",
      arrivedAtDestination: false,
      pickedUp: false,
      weight: "2 kg",
      realWeight: "2 kg",
      volumeWeight: null,
      billableWeight: "2 kg",
      price: null,
      notes: null,
      sourceId: "gs-pelni-surabaya",
      sourceName: "Jastip Pelni Surabaya",
      sourceType: "google_sheets_csv",
      syncedAt: "2026-11-01T00:00:00.000Z",
    };
    const inactivePackage = {
      ...activePackage,
      id: "cache:inactive",
      sourceId: "inactive-source",
    };
    resetOpsStoreForTest([activePackage, inactivePackage]);
    registerOpsPoolResolver(() => null, false);

    const normalizedActivePackage = {
      ...activePackage,
      status: "Sudah Diterima di Gudang" as const,
    };
    await expect(findCachedPackagesByResi(" cache-001 ")).resolves.toEqual([
      normalizedActivePackage,
    ]);
    await expect(findCachedPackagesByName("  budi santoso ")).resolves.toEqual([
      normalizedActivePackage,
    ]);
    await expect(findCachedPackagesByResi("CACHE-002")).resolves.toEqual([]);

    const row = {
      id: "db-cache-1",
      resi: "DB-001",
      customer_name: "Dewi Putri",
      service_type: "Jastip Pelni",
      route: null,
      warehouse_location: "Surabaya",
      warehouse_arrived_at: "2026-11-01",
      last_updated: "2026-11-01",
      status: "Dalam Perjalanan",
      arrived_at_destination: false,
      picked_up: false,
      weight: "1",
      real_weight: "1",
      volume_weight: null,
      billable_weight: "1",
      price: null,
      notes: null,
      source_id: "gs-pelni-surabaya",
      source_name: "Jastip Pelni Surabaya",
      source_type: "google_sheets_csv",
      synced_at: "2026-11-01T00:00:00.000Z",
    };
    const query = async (text: string, values: string[]) => {
      expect(text).toContain("JOIN data_sources ds");
      expect(text).toContain("ds.is_active = TRUE");
      if (text.includes("UPPER(pc.resi)")) {
        expect(values).toEqual(["DB-001"]);
      } else {
        expect(text).toContain("LOWER(pc.customer_name) = LOWER($1)");
        expect(values).toEqual(["dewi putri"]);
      }
      return { rows: [row] };
    };

    await expect(findCachedPackagesByResi("db-001", query)).resolves.toMatchObject([
      { resi: "DB-001", customerName: "Dewi Putri" },
    ]);
    await expect(findCachedPackagesByName("dewi putri", query)).resolves.toMatchObject([
      { resi: "DB-001", customerName: "Dewi Putri" },
    ]);
  });

  it("includes active Sheet cache packages in admin filters while preserving public privacy and DB priority", async () => {
    const cachedPackage: NormalizedPackage = {
      id: "cache:sheet-1",
      resi: "SHEET-001",
      customerName: "Pelanggan Sheet",
      packageNumber: null,
      serviceType: "Jastip Pelni",
      route: "Surabaya → Manokwari",
      warehouseLocation: "Surabaya",
      warehouseArrivedAt: "2026-12-02",
      lastUpdated: "2026-12-02",
      status: "Dalam Perjalanan",
      arrivedAtDestination: false,
      pickedUp: false,
      weight: "2 kg",
      realWeight: "2 kg",
      volumeWeight: "3 kg",
      billableWeight: "3 kg",
      price: null,
      notes: null,
      sourceId: "gs-pelni-surabaya",
      sourceName: "Jastip Pelni Surabaya",
      sourceType: "google_sheets_csv",
      syncedAt: "2026-12-03T00:00:00.000Z",
    };
    const cachedDuplicate: NormalizedPackage = {
      ...cachedPackage,
      id: "cache:duplicate",
      resi: "DB-001",
    };
    resetOpsStoreForTest([cachedPackage, cachedDuplicate]);
    registerOpsPoolResolver(() => null, false);

    const emptyDatabase: PublicPackageQuery = async () => ({ rows: [] });
    const filtered = await filterPackagesForAdmin(
      {
        warehouse: "Surabaya",
        status: "Sudah Diterima di Gudang",
        from: "2026-12-02",
        to: "2026-12-03",
      },
      emptyDatabase,
    );
    expect(filtered.packages.map((pkg) => pkg.resi)).toEqual(["DB-001", "SHEET-001"]);
    expect(filtered.availableServices).toContain("Jastip Pelni");
    expect(filtered.availableWarehouses).toContain("Surabaya");

    const arrivedInManokwari = await filterPackagesForAdmin(
      { status: "Tiba di Manokwari" },
      emptyDatabase,
    );
    expect(arrivedInManokwari.packages).toEqual([]);

    const dbRow: PublicPackageRow = {
      record_id: "db-1",
      resi: "db-001",
      customer_name: "Pelanggan Database",
      package_number: null,
      package_date: "2026-12-02",
      last_updated: "2026-12-03",
      service_type: "Jastip Pelni",
      route: "Surabaya → Manokwari",
      last_location: "Manokwari",
      real_weight: "1",
      volume_weight: null,
      billable_weight: "1",
      total_shipping: "25000",
      all_picked_up: false,
      arrived_at_destination: true,
    };
    const databaseQuery: PublicPackageQuery = async () => ({ rows: [dbRow] });
    const search = await searchPackagesForAdmin(
      "DB-001",
      { includeAllHistory: true },
      databaseQuery,
    );
    expect(search.results).toHaveLength(1);
    expect(search.results[0]?.sourceType).toBe("postgres_tracking");
    expect(search.results[0]?.customerName).toBe("Pelanggan Database");

    const publicResult = toPublicTrackingResult(cachedPackage);
    expect(publicResult).toEqual({
      resi: "SHEET-001",
      customerName: null,
      packageNumber: null,
      packageDate: "2026-12-02",
      lastUpdated: "2026-12-02",
      serviceType: "Jastip Pelni",
      route: "Surabaya → Manokwari",
      lastLocation: "Gudang Jastip / Dalam Perjalanan ke Manokwari",
      realWeight: null,
      volumeWeight: null,
      billableWeight: null,
      totalShipping: null,
      arrivedAtDestination: false,
      pickedUp: false,
      status: "Dalam Perjalanan",
    });
    await expect(unifiedPublicSearchByResi("SHEET-001", emptyDatabase)).resolves.toEqual(
      publicResult,
    );
  });

  it("writes package cache in batches and rolls back a failed replacement", async () => {
    const packages: NormalizedPackage[] = Array.from({ length: 1001 }, (_, index) => ({
      id: `batch-${index}`,
      resi: `BATCH-${index}`,
      customerName: "Batch Customer",
      packageNumber: null,
      serviceType: "Jastip Pelni",
      route: null,
      warehouseLocation: "Surabaya",
      warehouseArrivedAt: "2026-11-01",
      lastUpdated: "2026-11-01",
      status: "Dalam Perjalanan",
      arrivedAtDestination: false,
      pickedUp: false,
      weight: null,
      realWeight: null,
      volumeWeight: null,
      billableWeight: null,
      price: null,
      notes: null,
      sourceId: "batch-source",
      sourceName: "Batch Source",
      sourceType: "google_sheets_csv",
      syncedAt: "2026-11-01T00:00:00.000Z",
    }));
    const statements: Array<{ text: string; values: Array<string | number | boolean | null> }> = [];
    let released = false;
    const client = {
      query: async (
        text: string,
        values: Array<string | number | boolean | null> = [],
      ): Promise<unknown> => {
        statements.push({ text, values });
        return {};
      },
      release: () => {
        released = true;
      },
    };

    await replacePackagesForSource("batch-source", packages, client);
    const inserts = statements.filter(({ text }) => text.includes("INSERT INTO package_cache"));
    expect(inserts.map(({ values }) => values.length)).toEqual([500 * 21, 500 * 21, 21]);
    expect(
      inserts.flatMap(({ values }) => values.filter((_value, index) => index % 21 === 0)),
    ).toEqual(packages.map((pkg) => pkg.id));
    expect(statements.map(({ text }) => text.trim())).toEqual([
      "BEGIN",
      "DELETE FROM package_cache WHERE source_id = $1",
      ...inserts.map(({ text }) => text),
      "COMMIT",
    ]);
    expect(released).toBe(true);

    const failedStatements: string[] = [];
    const failingClient = {
      query: async (text: string): Promise<unknown> => {
        failedStatements.push(text.trim());
        if (text.includes("INSERT INTO package_cache")) throw new Error("insert failed");
        return {};
      },
      release: () => {},
    };
    await expect(
      replacePackagesForSource("batch-source", packages.slice(0, 1), failingClient),
    ).rejects.toThrow("insert failed");
    expect(failedStatements).toEqual([
      "BEGIN",
      "DELETE FROM package_cache WHERE source_id = $1",
      expect.stringContaining("INSERT INTO package_cache"),
      "ROLLBACK",
    ]);
  });

  it("uses a single scheduled run and continues after one source throws", async () => {
    registerOpsPoolResolver(() => null, false);
    resetOpsStoreForTest();
    await expect(getOperationalSettings()).resolves.toMatchObject({
      searchWindowMonths: 2,
      applySearchWindowToPublic: true,
    });
    expect(getSyncIntervalMinutes(undefined)).toBe(30);
    expect(getSyncIntervalMinutes("0")).toBe(0);
    expect(getSyncIntervalMinutes("45")).toBe(45);
    expect(getSyncIntervalMinutes("invalid")).toBeNull();

    let rejectFirst!: (error: Error) => void;
    const firstSourceGate = new Promise<never>((_resolve, reject) => {
      rejectFirst = reject;
    });
    const attemptedSources: string[] = [];
    const recordedFailures: string[] = [];
    const syncSource = async (id: string) => {
      attemptedSources.push(id);
      if (id === "gs-pelni-surabaya") await firstSourceGate;
      return {
        ok: true,
        summary: {
          rowsRead: 0,
          rowsValid: 0,
          rowsSkipped: 0,
          rowsSkippedBeforeStartDate: 0,
          rowsError: 0,
          syncedAt: new Date().toISOString(),
        },
      };
    };
    const recordFailure = async (id: string) => {
      recordedFailures.push(id);
    };

    const scheduledRun = syncActiveDataSources(syncSource, recordFailure);
    await new Promise((resolve) => setTimeout(resolve, 0));
    await syncActiveDataSources(syncSource, recordFailure);
    expect(attemptedSources).toEqual(["gs-pelni-surabaya"]);

    rejectFirst(new Error("source unavailable"));
    await scheduledRun;
    expect(attemptedSources).toEqual(["gs-pelni-surabaya", "gs-reguler-jakarta"]);
    expect(recordedFailures).toEqual(["gs-pelni-surabaya"]);
  });

  it("prevents overlapping manual syncs for the same source", async () => {
    const results = await Promise.all([
      syncDataSourceById("missing-source"),
      syncDataSourceById("missing-source"),
    ]);
    expect(results.map((result) => result.summary.message).sort()).toEqual([
      "Sinkronisasi sumber ini sedang berjalan.",
      "Sumber data tidak ditemukan.",
    ]);
  });

  it("displays every database candidate and surfaces tracking query failures", async () => {
    const rows: PublicPackageRow[] = ["Pelanggan Pertama", "Pelanggan Kedua"].map(
      (customer_name) => ({
        resi: "SHARED-777",
        customer_name,
        package_number: null,
        package_date: new Date().toISOString().slice(0, 10),
        last_updated: new Date().toISOString().slice(0, 10),
        service_type: "Jastip Pelni",
        route: "Surabaya → Manokwari",
        last_location: "Surabaya",
        real_weight: "3",
        volume_weight: null,
        billable_weight: "3",
        total_shipping: null,
        all_picked_up: false,
        arrived_at_destination: false,
      }),
    );
    const query: PublicPackageQuery = async (_text, _values) => ({ rows });

    const result = await searchPackagesForAdmin("SHARED-777", { includeAllHistory: true }, query);
    expect(result.isAmbiguous).toBe(true);
    expect(result.results).toHaveLength(2);
    expect(result.distinctCustomers).toEqual(["Pelanggan Pertama", "Pelanggan Kedua"]);

    const failingQuery: PublicPackageQuery = async () => {
      throw new Error("database unavailable");
    };
    await expect(
      searchPackagesForAdmin("SHARED-777", { includeAllHistory: true }, failingQuery),
    ).rejects.toThrow("database unavailable");
  });

  it("filters package exports from live tracking database rows", async () => {
    const rows: PublicPackageRow[] = [
      {
        record_id: "1",
        resi: "LIVE-1",
        customer_name: "Pelanggan Database",
        package_number: "PKT-1",
        package_date: "2026-11-10",
        last_updated: "2026-11-11",
        service_type: "Jastip Pelni",
        route: "Surabaya → Manokwari",
        last_location: "Manokwari",
        real_weight: "2",
        volume_weight: null,
        billable_weight: "2",
        total_shipping: "50000",
        all_picked_up: false,
        arrived_at_destination: true,
      },
      {
        record_id: "2",
        resi: "LIVE-1",
        customer_name: "Pelanggan Database",
        package_number: "PKT-1B",
        package_date: "2026-11-10",
        last_updated: "2026-11-11",
        service_type: "Jastip Pelni",
        route: "Surabaya → Manokwari",
        last_location: "Manokwari",
        real_weight: "1",
        volume_weight: null,
        billable_weight: "1",
        total_shipping: "25000",
        all_picked_up: false,
        arrived_at_destination: true,
      },
      {
        record_id: "4",
        resi: "MISSING-DATE",
        customer_name: "Pelanggan Tanpa Tanggal Tiba",
        package_number: null,
        package_date: null,
        last_updated: "2026-11-10",
        service_type: "Jastip Pelni",
        route: "Surabaya → Manokwari",
        last_location: "Manokwari",
        real_weight: "1",
        volume_weight: null,
        billable_weight: "1",
        total_shipping: null,
        all_picked_up: false,
        arrived_at_destination: true,
      },
      {
        resi: "LIVE-2",
        customer_name: "Pelanggan Lain",
        package_number: null,
        package_date: "2026-11-12",
        last_updated: "2026-11-12",
        service_type: "Jastip Pesawat",
        route: "Jakarta → Manokwari",
        last_location: "Jakarta",
        real_weight: "1",
        volume_weight: null,
        billable_weight: "1",
        total_shipping: "25000",
        all_picked_up: false,
        arrived_at_destination: false,
      },
      {
        resi: "ARCHIVE-1",
        customer_name: "Pelanggan Arsip",
        package_number: null,
        package_date: "2025-12-01",
        last_updated: "2025-12-01",
        service_type: "Jastip Pelni",
        route: "Surabaya → Manokwari",
        last_location: "Surabaya",
        real_weight: "3",
        volume_weight: null,
        billable_weight: "3",
        total_shipping: null,
        all_picked_up: false,
        arrived_at_destination: false,
      },
    ];
    let queryText = "";
    let queryValues: string[] = [];
    const query: PublicPackageQuery = async (text, values) => {
      queryText = text;
      queryValues = values;
      return { rows };
    };

    const result = await filterPackagesForAdmin(
      {
        service: "jastip pelni+",
        from: "2026-11-10",
        to: "2026-11-10",
        warehouse: "Manokwari",
        status: "Tiba di Manokwari",
        search: "live-1",
      },
      query,
    );

    expect(queryText).toContain("WHERE TRUE");
    expect(queryText).toContain("GROUP BY resi_key, customer_key, record_id");
    expect(queryValues).toEqual([]);
    expect(result.packages.map((pkg) => pkg.resi)).toEqual(["LIVE-1", "LIVE-1"]);
    expect(result.packages[0]?.id).not.toBe(result.packages[1]?.id);
    expect(result.packages[0]?.sourceType).toBe("postgres_tracking");
    expect(result.packages[0]?.price).toBe("50000");
    expect(result.availableServices).toEqual(["Jastip Pelni", "Jastip Pesawat"]);
    expect(result.excludedByWindowCount).toBe(0);

    const pagedResult = await filterPackagesForAdmin({ page: 2, pageSize: 1 }, query);
    expect(pagedResult.total).toBe(5);
    expect(pagedResult.packages).toHaveLength(1);

    const failingQuery: PublicPackageQuery = async () => {
      throw new Error("database unavailable");
    };
    await expect(filterPackagesForAdmin({}, failingQuery)).rejects.toThrow("database unavailable");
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
    const invalidUnit = await handleCreateDataSource(
      {
        name: "Invalid Unit Source",
        serviceType: "Jastip Pelni",
        warehouseLocation: "Surabaya",
        sourceType: "apps_script",
        weightUnit: "pounds",
        sourceUrl: "https://script.google.com/macros/s/AKfycbTestUrl/exec",
      },
      owner,
      "203.0.113.10",
    );
    expect(invalidUnit.status).toBe(400);

    const createRes = await handleCreateDataSource(
      {
        name: "Pelni Surabaya Test",
        serviceType: "Jastip Pelni",
        warehouseLocation: "Surabaya",
        sourceType: "apps_script",
        weightUnit: "gram",
        sourceUrl: "https://script.google.com/macros/s/AKfycbTestUrl/exec",
        secretToken: "super-secret-apps-script-token",
      },
      owner,
      "203.0.113.10",
    );
    expect(createRes.status).toBe(201);
    expect(createRes.payload).toMatchObject({
      success: true,
      data: { weightUnit: "gram" },
    });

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
