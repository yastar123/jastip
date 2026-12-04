import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "@/lib/auth-context";
import { CMSProvider } from "@/lib/cms-context";
import { DEFAULT_CMS_DATA } from "@/lib/cms-defaults";
import { SiteHeader } from "@/components/site-header";
import { SiteFooter } from "@/components/site-footer";
import { WhatsAppFloat } from "@/components/whatsapp-float";
import { HomePageView } from "@/routes/index";
import { LayananPageView } from "@/routes/layanan";
import { LacakPageView } from "@/routes/lacak";
import { KontakPageView } from "@/routes/kontak";
import { Route as AdminRoute } from "@/routes/admin";
import { DataSourcesPanel } from "@/components/admin/data-sources-panel";
import { PackageExportPanel } from "@/components/admin/package-export-panel";
import { PackageSearchPanel } from "@/components/admin/package-search-panel";
import { getUniqueServiceOptions } from "@/components/admin/package-export-panel";
import {
  formatAppliedFilterSummary,
  hasUnappliedPackageFilters,
  isLargePackageExport,
} from "@/lib/package-export-filters";

vi.mock("@tanstack/react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-router")>();
  return {
    ...actual,
    Link: ({
      to,
      hash,
      children,
      ...rest
    }: {
      to?: string;
      hash?: string;
      children?: React.ReactNode;
      [key: string]: unknown;
    }) => (
      <a href={`${to ?? "/"}${hash ? `#${hash}` : ""}`} {...rest}>
        {children}
      </a>
    ),
    useRouterState: (opts?: {
      select?: (state: { location: { pathname: string } }) => unknown;
    }) => {
      const state = { location: { pathname: "/" } };
      return opts?.select ? opts.select(state) : state;
    },
  };
});

function mockApiFetch() {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input.toString();

    if (url.includes("/api/health")) {
      return new Response(
        JSON.stringify({
          status: "ok",
          ready: true,
          database: { engine: "PostgreSQL", isPostgresConnected: true, fallbackActive: false },
          trackingDatabaseConnected: true,
          adminAuthConfigured: true,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    if (url.includes("/api/auth/me")) {
      const token = localStorage.getItem("jastip_anggun_auth_token") ?? "";
      const storedUser = localStorage.getItem("jastip_anggun_auth_user");
      if (!token || !storedUser) {
        return new Response(JSON.stringify({ success: false }), { status: 401 });
      }
      return new Response(
        JSON.stringify({ success: true, authenticated: true, user: JSON.parse(storedUser) }),
        {
          status: 200,
          headers: { "Content-Type": "application/json" },
        },
      );
    }

    if (url.includes("/api/cms")) {
      return new Response(JSON.stringify({ success: true, data: DEFAULT_CMS_DATA }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    if (url.includes("/api/public/track")) {
      return new Response(
        JSON.stringify({
          success: true,
          data: [
            {
              resi: "AJ-TEST-100",
              customerName: "Siti Aminah",
              packageNumber: null,
              packageDate: "2026-11-05",
              lastUpdated: "2026-11-06",
              serviceType: "Jastip Pelni",
              route: "Surabaya → Manokwari",
              lastLocation: "Gudang Manokwari",
              realWeight: 3,
              volumeWeight: null,
              billableWeight: 3,
              totalShipping: 54000,
              arrivedAtDestination: true,
              pickedUp: false,
              status: "Bisa Diambil",
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    if (url.includes("/api/admin/packages/search")) {
      return new Response(
        JSON.stringify({
          success: true,
          data: {
            results: [
              {
                id: "pg:AJ-TEST-100",
                resi: "AJ-TEST-100",
                customerName: "Siti Aminah",
                packageNumber: null,
                serviceType: "Jastip Pelni",
                route: "Surabaya → Manokwari",
                warehouseLocation: "Surabaya",
                warehouseArrivedAt: "2026-11-05",
                lastUpdated: "2026-11-06",
                status: "Belum Diambil",
                arrivedAtDestination: true,
                pickedUp: false,
                weight: "3",
                realWeight: 3,
                volumeWeight: null,
                billableWeight: 3,
                price: 54000,
                notes: "Dus aman",
                sourceId: "gs-pelni-surabaya",
                sourceName: "Jastip Pelni Surabaya",
                sourceType: "google_sheets_csv",
                syncedAt: "2026-11-26T00:00:00.000Z",
              },
            ],
            matchType: "suffix",
            isAmbiguous: false,
            distinctCustomers: ["Siti Aminah"],
            windowMonths: 3,
            includeAllHistory: false,
            excludedByWindowCount: 0,
            lastSyncedAt: "2026-11-26T00:00:00.000Z",
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    if (url.includes("/api/admin/packages")) {
      return new Response(
        JSON.stringify({
          success: true,
          data: {
            packages: [],
            total: 0,
            windowMonths: 3,
            includeAllHistory: false,
            excludedByWindowCount: 0,
            lastSyncedAt: "2026-11-26T00:00:00.000Z",
            availableServices: ["Jastip Pelni"],
            availableWarehouses: ["Surabaya", "Jakarta"],
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    if (url.includes("/api/admin/settings")) {
      return new Response(
        JSON.stringify({
          success: true,
          data: {
            syncStartDate: "2026-09-01",
            searchWindowMonths: 3,
            applySearchWindowToPublic: false,
            lastGlobalSyncAt: null,
            updatedBy: null,
            updatedAt: "2026-11-26T00:00:00.000Z",
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    if (url.includes("/api/admin/data-sources")) {
      return new Response(JSON.stringify({ success: true, data: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    if (url.includes("/api/admin/audit-logs")) {
      return new Response(JSON.stringify({ success: true, data: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    return new Response(JSON.stringify({ success: true, data: {} }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });
}

function renderWithProviders(node: React.ReactNode) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);

  return {
    container,
    render: async () => {
      await act(async () => {
        root.render(
          <QueryClientProvider client={queryClient}>
            <AuthProvider>
              <CMSProvider initialData={DEFAULT_CMS_DATA}>{node}</CMSProvider>
            </AuthProvider>
          </QueryClientProvider>,
        );
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 20));
      });
    },
    unmount: async () => {
      await act(async () => root.unmount());
      container.remove();
    },
  };
}

describe("UI & Menu Smoke Tests (Public Pages + All Admin Dashboard Tabs)", () => {
  it("deduplicates service filter options regardless of case, spacing, or trailing plus", () => {
    expect(
      getUniqueServiceOptions(
        ["Jastip Hemat", "Jastip Pesawat"],
        ["jastip hemat+", "jastip kargo", "JASTIP  PESAWAT"],
      ),
    ).toEqual(["Jastip Hemat", "Jastip Pesawat", "jastip kargo"]);
  });

  it("summarizes applied export filters and detects unapplied or large-export states", () => {
    const appliedFilters = {
      service: "all",
      from: "2026-12-01",
      to: "2026-12-03",
      warehouse: "all",
      status: "all",
      search: "",
    };
    expect(formatAppliedFilterSummary(412, appliedFilters, 2, true)).toContain(
      "Menampilkan 412 paket · 01 Des–03 Des 2026 · Semua gudang",
    );
    expect(hasUnappliedPackageFilters({ ...appliedFilters, search: "resi" }, appliedFilters)).toBe(
      true,
    );
    expect(hasUnappliedPackageFilters(appliedFilters, appliedFilters)).toBe(false);
    expect(isLargePackageExport(2000)).toBe(false);
    expect(isLargePackageExport(2001)).toBe(true);
  });

  it("shows source weight unit choices and highlights export filters before applying them", async () => {
    const sourcesView = renderWithProviders(<DataSourcesPanel />);
    try {
      await sourcesView.render();
      const addSourceButton = Array.from(sourcesView.container.querySelectorAll("button")).find(
        (button) => button.textContent?.includes("Tambah Sumber Data"),
      );
      expect(addSourceButton).toBeDefined();
      await act(async () => addSourceButton!.click());
      expect(sourcesView.container.textContent).toContain("Satuan Berat");
      expect(
        sourcesView.container.querySelector('select option[value="auto"]')?.textContent,
      ).toContain("Otomatis");
    } finally {
      await sourcesView.unmount();
    }

    const exportView = renderWithProviders(<PackageExportPanel />);
    try {
      await exportView.render();
      expect(exportView.container.textContent).toContain("Menampilkan 0 paket");
      expect(exportView.container.textContent).toContain("Semua gudang");

      const serviceSelect = exportView.container.querySelector(
        "form select",
      ) as HTMLSelectElement | null;
      expect(serviceSelect).not.toBeNull();
      await act(async () => {
        serviceSelect!.value = "Jastip Hemat";
        serviceSelect!.dispatchEvent(new Event("change", { bubbles: true }));
      });
      expect(exportView.container.textContent).toContain(
        "Filter belum diterapkan — tekan Tampilkan Data",
      );

      const applyButton = Array.from(exportView.container.querySelectorAll("button")).find(
        (button) => button.textContent?.includes("Tampilkan Data"),
      );
      await act(async () => applyButton!.click());
      expect(exportView.container.textContent).not.toContain(
        "Filter belum diterapkan — tekan Tampilkan Data",
      );
    } finally {
      await exportView.unmount();
    }
  });

  it("supports immediate barcode-style Enter searches and marks suffix results", async () => {
    const view = renderWithProviders(<PackageSearchPanel />);
    try {
      await view.render();
      const input = view.container.querySelector('input[type="text"]') as HTMLInputElement;
      expect(input.placeholder).toBe("Scan barcode atau ketik resi / 5 karakter terakhir resi");
      expect(document.activeElement).toBe(input);

      await act(async () => {
        const valueSetter = Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          "value",
        )?.set;
        valueSetter?.call(input, "12345");
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
        await new Promise((resolve) => setTimeout(resolve, 20));
      });

      expect(view.container.textContent).toContain("Cocok berdasarkan 5 karakter terakhir");
      expect(view.container.textContent).toContain("AJ-TEST-100");
      expect(document.activeElement).toBe(input);
      expect(input.selectionStart).toBe(0);
      expect(input.selectionEnd).toBe(input.value.length);
    } finally {
      await view.unmount();
    }
  });

  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal("fetch", mockApiFetch());
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
  });

  it("renders Header, Footer, WhatsAppFloat, and all 4 public pages cleanly", async () => {
    const view = renderWithProviders(
      <>
        <SiteHeader />
        <HomePageView />
        <LayananPageView />
        <LacakPageView />
        <KontakPageView />
        <SiteFooter />
        <WhatsAppFloat />
      </>,
    );

    try {
      await view.render();
      const text = view.container.textContent ?? "";

      // Navbar & menus
      expect(text).toContain("Beranda");
      expect(text).toContain("Layanan & Tarif");
      expect(text).toContain("Lacak Paket");
      expect(text).toContain("Kontak");
      expect(text).toContain("Hubungi Admin");

      // Home, Layanan, Lacak, Kontak sections
      expect(text).toContain("Layanan Kami");
      expect(text).toContain("Jastip Hemat");
      expect(text).toContain("Jastip Pesawat");
      expect(text).toContain("Jastip Kargo");
      expect(text).toContain("Jastip Pelni");
      expect(text).toContain("Tracking Paket");
      expect(text).toContain("Manokwari");

      // Interactive Lacak search test
      const searchInput = view.container.querySelector(
        'input[placeholder*="Nama"], input[placeholder*="nama"], input[type="text"]',
      ) as HTMLInputElement | null;
      expect(searchInput).not.toBeNull();
    } finally {
      await view.unmount();
      vi.unstubAllGlobals();
    }
  });

  it("renders Admin login screen when unauthenticated", async () => {
    const AdminPage = AdminRoute.options.component!;
    const view = renderWithProviders(<AdminPage />);
    try {
      await view.render();
      const text = view.container.textContent ?? "";
      expect(text).toContain("Login Dashboard");
      expect(text).toContain("Email Admin");
      expect(text).toContain("Kata Sandi");
      expect(text).toContain("Masuk ke Dashboard");
    } finally {
      await view.unmount();
      vi.unstubAllGlobals();
    }
  });

  it("renders and navigates all 12 Admin Dashboard tabs for OWNER", async () => {
    localStorage.setItem("jastip_anggun_auth_token", "fake-owner-token");
    localStorage.setItem(
      "jastip_anggun_auth_user",
      JSON.stringify({
        email: "admin@jastipanggunjaya.com",
        name: "Owner Jastip",
        role: "OWNER",
      }),
    );

    const AdminPage = AdminRoute.options.component!;
    const view = renderWithProviders(<AdminPage />);
    try {
      await view.render();

      const expectedTabs = [
        "Ringkasan Dashboard",
        "Cari Paket",
        "Daftar & Export Paket",
        "Pengaturan Sumber Data",
        "Riwayat Perubahan",
        "Halaman Beranda",
        "Halaman Layanan",
        "Halaman Lacak",
        "Halaman Kontak",
        "Galeri & Gambar",
        "Header, Footer & Brand",
        "Live Preview Penuh",
      ];

      for (const tabLabel of expectedTabs) {
        const btn = Array.from(view.container.querySelectorAll("button")).find(
          (b) =>
            b.getAttribute("aria-label")?.includes(tabLabel) || b.textContent?.includes(tabLabel),
        );
        expect(btn, `Tab button "${tabLabel}" should be visible for OWNER`).toBeDefined();
        await act(async () => {
          btn!.click();
          await new Promise((r) => setTimeout(r, 15));
        });
        expect(view.container.textContent).toBeTruthy();
      }
    } finally {
      await view.unmount();
      vi.unstubAllGlobals();
    }
  });

  it("hides OWNER-only tabs when logged in as ADMIN", async () => {
    localStorage.setItem("jastip_anggun_auth_token", "fake-admin-token");
    localStorage.setItem(
      "jastip_anggun_auth_user",
      JSON.stringify({
        email: "staff@jastipanggunjaya.com",
        name: "Staf Operasional",
        role: "ADMIN",
      }),
    );

    const AdminPage = AdminRoute.options.component!;
    const view = renderWithProviders(<AdminPage />);
    try {
      await view.render();

      const buttonLabels = Array.from(view.container.querySelectorAll("button")).map(
        (b) => `${b.getAttribute("aria-label") ?? ""} ${b.textContent ?? ""}`,
      );
      expect(buttonLabels.some((t) => t.includes("Cari Paket"))).toBe(true);
      expect(buttonLabels.some((t) => t.includes("Daftar & Export Paket"))).toBe(true);
      expect(buttonLabels.some((t) => t.includes("Pengaturan Sumber Data"))).toBe(false);
      expect(buttonLabels.some((t) => t.includes("Riwayat Perubahan"))).toBe(false);
    } finally {
      await view.unmount();
      vi.unstubAllGlobals();
    }
  });
});
