import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  FileDown,
  Filter,
  RefreshCw,
  CheckSquare,
  Square,
  ShieldAlert,
  ChevronLeft,
  ChevronRight,
  Package,
  Clock,
} from "lucide-react";
import { toast } from "sonner";
import { getAuthToken } from "@/lib/auth-context";
import { useCMS } from "@/lib/cms-context";
import { getSiteLogoUrl } from "@/lib/site";
import {
  DEFAULT_PDF_COLUMN_KEYS,
  INTERNAL_PDF_COLUMNS,
  type NormalizedPackage,
  type PdfColumnKey,
  PUBLIC_PDF_COLUMNS,
} from "@/lib/tracking";
import {
  determinePdfOrientation,
  generatePackagesPdf,
  type PdfOrientationMode,
  sanitizeExportColumns,
} from "@/lib/pdf-export";
import {
  formatAppliedFilterSummary,
  hasUnappliedPackageFilters,
  isLargePackageExport,
} from "@/lib/package-export-filters";

const COLUMN_PREFS_STORAGE_KEY = "jastip_admin_pdf_columns_v1";
const PAGE_SIZE = 8;

export function getUniqueServiceOptions(
  configuredServices: string[],
  databaseServices: string[],
): string[] {
  const options = new Map<string, string>();
  for (const serviceName of [...configuredServices, ...databaseServices]) {
    const displayName = serviceName.trim().replace(/\s+/g, " ");
    const key = displayName.toLowerCase().replace(/\+$/, "").trim();
    if (key && !options.has(key)) options.set(key, displayName);
  }
  return Array.from(options.values());
}

type FilterApiResponse = {
  success: boolean;
  data?: {
    packages: NormalizedPackage[];
    total: number;
    windowMonths: number;
    includeAllHistory: boolean;
    excludedByWindowCount: number;
    lastSyncedAt: string | null;
    availableServices: string[];
    availableWarehouses: string[];
  };
  error?: string;
};

export function PackageExportPanel() {
  const { draftData } = useCMS();
  const [service, setService] = useState("all");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [warehouse, setWarehouse] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [textQuery, setTextQuery] = useState("");
  const [appliedFilters, setAppliedFilters] = useState({
    service: "all",
    from: "",
    to: "",
    warehouse: "all",
    status: "all",
    search: "",
  });

  const [page, setPage] = useState(1);
  const [selectedColumns, setSelectedColumns] = useState<PdfColumnKey[]>(() => {
    if (typeof window !== "undefined") {
      try {
        const raw = localStorage.getItem(COLUMN_PREFS_STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw) as PdfColumnKey[];
          // Always ensure internal price column starts unchecked by default
          const sanitized = sanitizeExportColumns(parsed, false);
          if (sanitized.length > 0) return sanitized;
        }
      } catch {
        // Ignore storage read error
      }
    }
    return DEFAULT_PDF_COLUMN_KEYS;
  });

  const [includeInternalColumn, setIncludeInternalColumn] = useState(false);
  const [showInternalSection, setShowInternalSection] = useState(false);
  const [orientationMode, setOrientationMode] = useState<PdfOrientationMode>("auto");
  const [isExporting, setIsExporting] = useState(false);

  // Persist non-internal column selection in localStorage
  useEffect(() => {
    if (typeof window !== "undefined") {
      try {
        localStorage.setItem(
          COLUMN_PREFS_STORAGE_KEY,
          JSON.stringify(sanitizeExportColumns(selectedColumns, false)),
        );
      } catch {
        // Ignore storage error
      }
    }
  }, [selectedColumns]);

  const { data, isFetching, error, refetch } = useQuery({
    queryKey: ["admin-packages-filter", appliedFilters, page],
    queryFn: async () => {
      const token = getAuthToken();
      const params = new URLSearchParams();
      if (appliedFilters.service !== "all") params.set("service", appliedFilters.service);
      if (appliedFilters.from) params.set("from", appliedFilters.from);
      if (appliedFilters.to) params.set("to", appliedFilters.to);
      if (appliedFilters.warehouse !== "all") params.set("warehouse", appliedFilters.warehouse);
      if (appliedFilters.status !== "all") params.set("status", appliedFilters.status);
      if (appliedFilters.search) params.set("search", appliedFilters.search);
      params.set("page", String(page));
      params.set("pageSize", String(PAGE_SIZE));

      const res = await fetch(`/api/admin/packages?${params.toString()}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      const json = (await res.json()) as FilterApiResponse;
      if (!res.ok || !json.success || !json.data) {
        throw new Error(json.error || "Gagal memuat daftar paket.");
      }
      return json.data;
    },
    staleTime: 60_000,
  });

  const packages = data?.packages ?? [];
  const totalPages = Math.max(1, Math.ceil((data?.total ?? 0) / PAGE_SIZE));
  const draftFilters = {
    service,
    from: fromDate,
    to: toDate,
    warehouse,
    status: statusFilter,
    search: textQuery,
  };
  const hasUnappliedFilters = hasUnappliedPackageFilters(draftFilters, appliedFilters);

  const activeColumns = useMemo(() => {
    const base = sanitizeExportColumns(selectedColumns, false);
    if (includeInternalColumn) {
      return [...base, "price"] as PdfColumnKey[];
    }
    return base;
  }, [selectedColumns, includeInternalColumn]);

  const effectiveOrientation = determinePdfOrientation(activeColumns.length, orientationMode);

  const togglePublicColumn = (key: Exclude<PdfColumnKey, "price">) => {
    setSelectedColumns((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key],
    );
  };

  const handleApplyFilters = (e: React.FormEvent) => {
    e.preventDefault();
    setPage(1);
    setAppliedFilters({
      service,
      from: fromDate,
      to: toDate,
      warehouse,
      status: statusFilter,
      search: textQuery.trim(),
    });
  };

  const handleExportPdf = async () => {
    if (!data || data.total === 0) {
      toast.error("Tidak ada data paket untuk diekspor.");
      return;
    }
    if (activeColumns.length === 0) {
      toast.error("Pilih minimal 1 kolom sebelum melakukan Export PDF.");
      return;
    }
    if (
      isLargePackageExport(data.total) &&
      !confirm("Ekspor besar, pertimbangkan mempersempit tanggal. Lanjutkan ekspor PDF?")
    ) {
      return;
    }
    if (
      includeInternalColumn &&
      !confirm(
        "PERINGATAN: Anda mencentang kolom nominal ongkir/pembayaran (Internal — jangan dibagikan). Lanjutkan mencetak PDF ini?",
      )
    ) {
      return;
    }

    setIsExporting(true);
    try {
      const token = getAuthToken();
      const params = new URLSearchParams();
      if (appliedFilters.service !== "all") params.set("service", appliedFilters.service);
      if (appliedFilters.from) params.set("from", appliedFilters.from);
      if (appliedFilters.to) params.set("to", appliedFilters.to);
      if (appliedFilters.warehouse !== "all") params.set("warehouse", appliedFilters.warehouse);
      if (appliedFilters.status !== "all") params.set("status", appliedFilters.status);
      if (appliedFilters.search) params.set("search", appliedFilters.search);
      params.set("all", "1");

      const response = await fetch(`/api/admin/packages?${params.toString()}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      const json = (await response.json()) as FilterApiResponse;
      if (!response.ok || !json.success || !json.data) {
        throw new Error(json.error || "Gagal memuat seluruh paket untuk diekspor.");
      }
      const exportPackages = json.data.packages;

      const result = await generatePackagesPdf({
        packages: exportPackages,
        columns: activeColumns,
        allowInternal: includeInternalColumn,
        orientationMode,
        serviceLabel: appliedFilters.service,
        fromDate: appliedFilters.from,
        toDate: appliedFilters.to,
        logoUrl: getSiteLogoUrl(draftData.site.logoUrl),
      });

      await fetch("/api/admin/packages/export-log", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          service: appliedFilters.service,
          from: appliedFilters.from,
          to: appliedFilters.to,
          rowCount: exportPackages.length,
          columns: activeColumns,
          includesInternal: includeInternalColumn,
          orientation: result.orientation,
          filename: result.filename,
        }),
      }).catch(() => {});

      toast.success(
        `PDF ${result.filename} (${exportPackages.length} paket, ${result.orientation.toUpperCase()}) berhasil diunduh.`,
      );
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Gagal membuat file PDF.");
    } finally {
      setIsExporting(false);
    }
  };

  const serviceOptions = getUniqueServiceOptions(
    draftData.services.map((service) => service.name),
    data?.availableServices ?? [],
  );

  const warehouseOptions = Array.from(
    new Set(["Jakarta", "Surabaya", "Makassar", "Manokwari", ...(data?.availableWarehouses ?? [])]),
  ).filter(Boolean);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight">Daftar & Export Paket</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Filter daftar paket berdasarkan layanan dan tanggal tiba di gudang, lalu ekspor laporan
            PDF rapi ukuran A4. Hasil menggabungkan database tracking dan Sheet aktif.
          </p>
        </div>
        {data?.lastSyncedAt && (
          <div className="inline-flex items-center gap-2 rounded-xl border border-border bg-card px-3.5 py-2 text-xs text-muted-foreground tabular-nums">
            <Clock className="size-3.5 text-gold-deep" />
            <span>
              Sinkron terakhir:{" "}
              <strong className="text-foreground">
                {new Intl.DateTimeFormat("id-ID", {
                  day: "2-digit",
                  month: "short",
                  hour: "2-digit",
                  minute: "2-digit",
                  timeZone: "Asia/Jayapura",
                }).format(new Date(data.lastSyncedAt))}{" "}
                WIT
              </strong>
            </span>
          </div>
        )}
      </div>

      {/* FILTER BAR */}
      <form
        onSubmit={handleApplyFilters}
        className="rounded-2xl border border-border bg-card p-5 space-y-4"
      >
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <label className="text-xs font-bold uppercase text-muted-foreground">
              Jenis Layanan
            </label>
            <select
              value={service}
              onChange={(e) => setService(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-input bg-background px-3 py-2.5 text-sm outline-none focus:ring-2 focus:ring-ring"
            >
              <option value="all">Semua Layanan</option>
              {serviceOptions.map((srv) => (
                <option key={srv} value={srv}>
                  {srv}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="text-xs font-bold uppercase text-muted-foreground">
              Dari Tanggal Tiba Gudang
            </label>
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-input bg-background px-3 py-2.5 text-sm outline-none focus:ring-2 focus:ring-ring"
            />
          </div>

          <div>
            <label className="text-xs font-bold uppercase text-muted-foreground">
              Sampai Tanggal Tiba Gudang
            </label>
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-input bg-background px-3 py-2.5 text-sm outline-none focus:ring-2 focus:ring-ring"
            />
          </div>

          <div>
            <label className="text-xs font-bold uppercase text-muted-foreground">
              Lokasi Gudang
            </label>
            <select
              value={warehouse}
              onChange={(e) => setWarehouse(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-input bg-background px-3 py-2.5 text-sm outline-none focus:ring-2 focus:ring-ring"
            >
              <option value="all">Semua Gudang</option>
              {warehouseOptions.map((wh) => (
                <option key={wh} value={wh}>
                  {wh}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="text-xs font-bold uppercase text-muted-foreground">
              Status Paket
            </label>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-input bg-background px-3 py-2.5 text-sm outline-none focus:ring-2 focus:ring-ring"
            >
              <option value="all">Semua Status</option>
              <option value="Sudah Diterima di Gudang">Sudah Diterima di Gudang</option>
              <option value="Dalam Perjalanan">Dalam Perjalanan</option>
              <option value="Tiba di Manokwari">Tiba di Manokwari</option>
              <option value="Belum Diambil">Belum Diambil</option>
              <option value="Sudah Diambil">Sudah Diambil</option>
            </select>
          </div>

          <div>
            <label className="text-xs font-bold uppercase text-muted-foreground">
              Cari Cepat (Nama / Resi)
            </label>
            <input
              type="text"
              value={textQuery}
              onChange={(e) => setTextQuery(e.target.value)}
              placeholder="Opsional..."
              className="mt-1.5 w-full rounded-xl border border-input bg-background px-3 py-2.5 text-sm outline-none focus:ring-2 focus:ring-ring"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
          <p className="text-xs text-muted-foreground tabular-nums">
            {data
              ? `${formatAppliedFilterSummary(data.total, appliedFilters, data.windowMonths, data.includeAllHistory)}${data.excludedByWindowCount > 0 && !appliedFilters.from && !appliedFilters.to ? ` (${data.excludedByWindowCount} arsip di luar rentang ${data.windowMonths} bulan)` : ""}`
              : "Tekan Tampilkan Data untuk memuat daftar dari database tracking."}
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setService("all");
                setFromDate("");
                setToDate("");
                setWarehouse("all");
                setStatusFilter("all");
                setTextQuery("");
                setPage(1);
                setAppliedFilters({
                  service: "all",
                  from: "",
                  to: "",
                  warehouse: "all",
                  status: "all",
                  search: "",
                });
              }}
              className="rounded-xl border border-border px-3.5 py-2 text-xs font-bold text-muted-foreground hover:bg-muted"
            >
              Reset Filter
            </button>
            <div className="flex flex-wrap items-center justify-end gap-2">
              {hasUnappliedFilters && (
                <span className="text-xs font-bold text-amber-700 dark:text-amber-300">
                  Filter belum diterapkan — tekan Tampilkan Data
                </span>
              )}
              <button
                type="submit"
                disabled={isFetching}
                className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-extrabold text-primary-foreground shadow-sm disabled:opacity-50 whitespace-nowrap shrink-0 ${
                  hasUnappliedFilters
                    ? "bg-primary ring-2 ring-primary/30 ring-offset-2 hover:bg-primary-deep"
                    : "bg-primary hover:bg-primary-deep"
                }`}
              >
                {isFetching ? (
                  <RefreshCw className="size-3.5 animate-spin" />
                ) : (
                  <Filter className="size-3.5" />
                )}
                <span>Tampilkan Data</span>
              </button>
            </div>
          </div>
        </div>
      </form>

      {/* PDF COLUMN PICKER & EXPORT CONTROLS */}
      <div className="rounded-2xl border border-border bg-card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-extrabold">Pilih Kolom & Format Export PDF</h2>
            <p className="text-xs text-muted-foreground">
              Preferensi kolom tersimpan otomatis. Orientasi saat ini:{" "}
              <strong className="text-foreground">
                A4 {effectiveOrientation === "landscape" ? "Landscape" : "Portrait"}
              </strong>{" "}
              ({activeColumns.length} kolom dipilih).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setSelectedColumns(PUBLIC_PDF_COLUMNS.map((c) => c.key))}
              className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1.5 text-xs font-bold hover:bg-muted"
            >
              <CheckSquare className="size-3.5" />
              Pilih semua
            </button>
            <button
              type="button"
              onClick={() => {
                setSelectedColumns([]);
                setIncludeInternalColumn(false);
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1.5 text-xs font-bold hover:bg-muted"
            >
              <Square className="size-3.5" />
              Kosongkan
            </button>
            <select
              aria-label="Orientasi halaman PDF"
              value={orientationMode}
              onChange={(e) => setOrientationMode(e.target.value as PdfOrientationMode)}
              className="rounded-lg border border-input bg-background px-2.5 py-1.5 text-xs font-bold outline-none"
            >
              <option value="auto">Orientasi: Otomatis</option>
              <option value="portrait">Portrait</option>
              <option value="landscape">Landscape</option>
            </select>
            <button
              type="button"
              onClick={handleExportPdf}
              disabled={isExporting || packages.length === 0 || activeColumns.length === 0}
              className="inline-flex items-center gap-2 rounded-xl bg-gradient-gold px-4 py-2 text-xs font-extrabold text-accent-foreground shadow-sm hover:opacity-90 disabled:opacity-40 whitespace-nowrap shrink-0"
            >
              <FileDown className="size-4" />
              <span>{isExporting ? "Menyiapkan PDF..." : `Export PDF (${packages.length})`}</span>
            </button>
          </div>
        </div>

        <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
          {PUBLIC_PDF_COLUMNS.map((col) => {
            const checked = selectedColumns.includes(col.key);
            return (
              <label
                key={col.key}
                className={`flex cursor-pointer items-center gap-2.5 rounded-xl border px-3 py-2.5 text-xs font-semibold transition-colors ${
                  checked
                    ? "border-primary bg-primary/5 text-foreground"
                    : "border-border bg-background text-muted-foreground hover:bg-muted/40"
                }`}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => togglePublicColumn(col.key)}
                  className="size-4 accent-primary"
                />
                <span>{col.label}</span>
              </label>
            );
          })}
        </div>

        {/* INTERNAL GUARDED SECTION */}
        <div className="border-t border-border pt-3">
          <button
            type="button"
            onClick={() => setShowInternalSection((v) => !v)}
            className="inline-flex items-center gap-1.5 text-xs font-bold text-amber-700 hover:underline dark:text-amber-300"
          >
            <ShieldAlert className="size-3.5" />
            <span>
              {showInternalSection
                ? "Sembunyikan kolom internal"
                : "Internal — jangan dibagikan (opsional)"}
            </span>
          </button>

          {showInternalSection && (
            <div className="mt-3 rounded-xl border border-amber-300 bg-amber-50/70 p-3.5 dark:border-amber-500/30 dark:bg-amber-500/10">
              <p className="text-xs font-semibold text-amber-900 dark:text-amber-200">
                Kolom di bawah bersifat rahasia internal perusahaan dan nonaktif secara default.
              </p>
              <div className="mt-2 flex flex-wrap gap-3">
                {INTERNAL_PDF_COLUMNS.map((col) => (
                  <label
                    key={col.key}
                    className="flex cursor-pointer items-center gap-2 text-xs font-bold text-amber-950 dark:text-amber-100"
                  >
                    <input
                      type="checkbox"
                      checked={includeInternalColumn}
                      onChange={(e) => setIncludeInternalColumn(e.target.checked)}
                      className="size-4 accent-amber-600"
                    />
                    <span>{col.label}</span>
                  </label>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* DATA TABLE */}
      <div className="rounded-2xl border border-border bg-card overflow-hidden">
        {error && data && (
          <div
            role="alert"
            className="flex items-center justify-between gap-3 border-b border-border bg-destructive/5 px-4 py-3 text-xs text-destructive"
          >
            <span>Gagal memperbarui data. Data yang tampil adalah hasil pemuatan sebelumnya.</span>
            <button
              type="button"
              onClick={() => refetch()}
              className="shrink-0 font-bold underline"
            >
              Coba lagi
            </button>
          </div>
        )}
        {isFetching && !data ? (
          <div className="p-6 space-y-2.5">
            {Array.from({ length: PAGE_SIZE }).map((_, i) => (
              <div key={i} className="h-10 animate-pulse rounded-lg bg-muted/60" />
            ))}
          </div>
        ) : error && !data ? (
          <div className="p-6 text-sm text-destructive">
            {error instanceof Error ? error.message : "Gagal memuat data."}{" "}
            <button type="button" onClick={() => refetch()} className="font-bold underline">
              Coba lagi
            </button>
          </div>
        ) : packages.length === 0 ? (
          <div className="flex min-h-[220px] flex-col items-center justify-center px-6 py-12 text-center">
            <Package className="size-10 text-muted-foreground/60" />
            <h3 className="mt-3 text-base font-extrabold">Belum Ada Data Paket Tersinkron</h3>
            <p className="mt-1 max-w-md text-xs text-muted-foreground">
              Data pada daftar ini berasal dari sinkronisasi sumber data (OWNER → Pengaturan Sumber
              Data → Sinkronisasi Data) atau sesuaikan filter tanggal/layanan.
            </p>
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-border bg-muted/50 text-[11px] font-bold uppercase text-muted-foreground">
                  <tr>
                    <th className="px-4 py-3 w-12 text-center">No</th>
                    <th className="px-4 py-3">Nomor Resi</th>
                    <th className="px-4 py-3">Nama Pelanggan</th>
                    <th className="px-4 py-3">Layanan</th>
                    <th className="px-4 py-3">Tgl Tiba Gudang</th>
                    <th className="px-4 py-3">Gudang</th>
                    <th className="px-4 py-3">Berat</th>
                    <th className="px-4 py-3">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {packages.map((pkg, index) => (
                    <tr key={pkg.id} className="hover:bg-muted/30 transition-colors">
                      <td className="px-4 py-2.5 text-center tabular-nums text-muted-foreground">
                        {(page - 1) * PAGE_SIZE + index + 1}
                      </td>
                      <td className="px-4 py-2.5 font-mono font-bold text-foreground whitespace-nowrap">
                        {pkg.resi}
                      </td>
                      <td className="px-4 py-2.5 font-semibold text-foreground">
                        {pkg.customerName || "-"}
                      </td>
                      <td className="px-4 py-2.5 text-muted-foreground whitespace-nowrap">
                        {pkg.serviceType}
                      </td>
                      <td className="px-4 py-2.5 tabular-nums whitespace-nowrap">
                        {pkg.warehouseArrivedAt || "-"}
                      </td>
                      <td className="px-4 py-2.5 whitespace-nowrap">{pkg.warehouseLocation}</td>
                      <td className="px-4 py-2.5 tabular-nums whitespace-nowrap">
                        {pkg.weight || "-"}
                      </td>
                      <td className="px-4 py-2.5 whitespace-nowrap font-semibold">{pkg.status}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {totalPages > 1 && (
              <div className="flex items-center justify-between border-t border-border px-4 py-3 text-xs text-muted-foreground">
                <span className="tabular-nums">
                  Menampilkan {(page - 1) * PAGE_SIZE + 1}–
                  {Math.min(page * PAGE_SIZE, data?.total ?? 0)} dari {data?.total ?? 0} paket
                  {" · "}Halaman {page} dari {totalPages}
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1.5 font-bold hover:bg-muted disabled:opacity-40"
                  >
                    <ChevronLeft className="size-3.5" />
                    Sebelumnya
                  </button>
                  <button
                    type="button"
                    disabled={page >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1.5 font-bold hover:bg-muted disabled:opacity-40"
                  >
                    Berikutnya
                    <ChevronRight className="size-3.5" />
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
