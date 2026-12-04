import { describe, expect, it } from "vitest";
import { comparePackagesByCustomerName } from "@/lib/package-sort";
import type { NormalizedPackage } from "@/lib/tracking";

function packageEntry(
  customerName: string,
  resi: string,
  warehouseArrivedAt: string | null = "2026-12-01",
): NormalizedPackage {
  return {
    id: resi,
    resi,
    customerName,
    packageNumber: null,
    serviceType: "Jastip Pelni",
    route: null,
    warehouseLocation: "Surabaya",
    warehouseArrivedAt,
    lastUpdated: warehouseArrivedAt,
    status: "Sudah Diterima di Gudang",
    arrivedAtDestination: false,
    pickedUp: false,
    weight: null,
    realWeight: null,
    volumeWeight: null,
    billableWeight: null,
    price: null,
    notes: null,
    sourceId: "test",
    sourceName: "Test",
    sourceType: "google_sheets_csv",
    syncedAt: "2026-12-04T00:00:00.000Z",
  };
}

describe("admin package sorting", () => {
  it("sorts names case-insensitively and numerically, blank names last, then date and resi", () => {
    const packages = [
      packageEntry("", "EMPTY"),
      packageEntry("andi", "ANDI-OLD", "2026-11-30"),
      packageEntry("Andi", "ANDI-NEW", "2026-12-03"),
      packageEntry("10 Pelanggan", "TEN"),
      packageEntry("2 Pelanggan", "TWO"),
    ];

    expect(packages.sort(comparePackagesByCustomerName).map((pkg) => pkg.resi)).toEqual([
      "TWO",
      "TEN",
      "ANDI-NEW",
      "ANDI-OLD",
      "EMPTY",
    ]);
  });
});
