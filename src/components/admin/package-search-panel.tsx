import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Search,
  ScanBarcode,
  RefreshCw,
  MapPin,
  CalendarDays,
  Weight,
  Wallet,
  UserRound,
  Package,
  AlertTriangle,
  Info,
  Clock,
  FileText,
  Camera,
  Image,
} from "lucide-react";
import { getAuthToken } from "@/lib/auth-context";
import { readBarcodeFromImage } from "@/lib/barcode-reader";
import { normalizePackageSearchInput } from "@/lib/package-search-input";
import { type AdminPackageStatus, type NormalizedPackage } from "@/lib/tracking";
import { BarcodeScanDialog } from "./barcode-scan-dialog";

type AdminSearchApiResponse = {
  success: boolean;
  data?: {
    results: NormalizedPackage[];
    matchType: "exact" | "suffix" | "group";
    message?: string;
    groupInfo?: {
      requestedCount: number;
      foundCount: number;
      missingIds: number[];
      truncated: boolean;
    };
    isAmbiguous: boolean;
    distinctCustomers: string[];
    windowMonths: number;
    includeAllHistory: boolean;
    excludedByWindowCount: number;
    lastSyncedAt: string | null;
  };
  error?: string;
};

function formatSyncTime(iso: string | null): string {
  if (!iso) return "Belum pernah disinkronkan";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return `${new Intl.DateTimeFormat("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Asia/Jayapura",
  }).format(date)} WIT`;
}

function formatRupiahDisplay(raw: string | null): string {
  if (!raw) return "-";
  const num = Number(String(raw).replace(/[^0-9.-]/g, ""));
  if (!Number.isFinite(num) || num <= 0) return raw;
  return new Intl.NumberFormat("id-ID", {
    style: "currency",
    currency: "IDR",
    maximumFractionDigits: 0,
  }).format(num);
}

function getStatusClasses(status: AdminPackageStatus): string {
  switch (status) {
    case "Sudah Diambil":
      return "bg-amber-100 text-amber-900 border-amber-200 dark:bg-amber-400/15 dark:text-amber-300 dark:border-amber-400/30";
    case "Tiba di Manokwari":
    case "Belum Diambil":
      return "bg-emerald-100 text-emerald-900 border-emerald-200 dark:bg-emerald-400/15 dark:text-emerald-300 dark:border-emerald-400/30";
    case "Sudah Diterima di Gudang":
      return "bg-sky-100 text-sky-900 border-sky-200 dark:bg-sky-400/15 dark:text-sky-300 dark:border-sky-400/30";
    default:
      return "bg-blue-100 text-blue-900 border-blue-200 dark:bg-blue-400/15 dark:text-blue-300 dark:border-blue-400/30";
  }
}

function mostCommonValue(values: string[]): string {
  const counts = new Map<string, number>();
  for (const value of values) {
    const normalized = value.trim();
    if (normalized) counts.set(normalized, (counts.get(normalized) ?? 0) + 1);
  }
  return Array.from(counts.entries()).sort((first, second) => second[1] - first[1])[0]?.[0] ?? "-";
}

export function PackageSearchPanel() {
  const inputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const lastScannedCodeRef = useRef<{ code: string; at: number } | null>(null);
  const [inputValue, setInputValue] = useState("");
  const [debouncedResi, setDebouncedResi] = useState("");
  const [includeAllHistory, setIncludeAllHistory] = useState(true);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [isReadingImage, setIsReadingImage] = useState(false);
  const [scanError, setScanError] = useState("");

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  // Debounced search as admin types
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedResi(inputValue.trim());
    }, 350);
    return () => window.clearTimeout(timer);
  }, [inputValue]);

  const { data, isFetching, error, refetch } = useQuery({
    queryKey: ["admin-package-search", debouncedResi, includeAllHistory],
    enabled: debouncedResi.length > 0,
    queryFn: async () => {
      const token = getAuthToken();
      const params = new URLSearchParams({
        resi: debouncedResi,
        ...(includeAllHistory ? { includeAllHistory: "1" } : {}),
      });
      const res = await fetch(`/api/admin/packages/search?${params.toString()}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      const json = (await res.json()) as AdminSearchApiResponse;
      if (!res.ok || !json.success || !json.data) {
        throw new Error(json.error || "Gagal mencari data paket.");
      }
      return json.data;
    },
  });
  const groupCustomerName =
    data?.matchType === "group" ? mostCommonValue(data.results.map((pkg) => pkg.customerName)) : "";
  const groupServiceType =
    data?.matchType === "group" ? mostCommonValue(data.results.map((pkg) => pkg.serviceType)) : "";

  useEffect(() => {
    if (!isFetching && (data || error)) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [data, error, isFetching]);

  const submitSearch = useCallback(
    (value: string) => {
      try {
        const normalized = normalizePackageSearchInput(value);
        setScanError("");
        setInputValue(normalized);
        if (normalized === debouncedResi) {
          void refetch();
        } else {
          setDebouncedResi(normalized);
        }
      } catch (error: unknown) {
        setScanError(
          error instanceof Error ? error.message : "Kode tidak valid. Silakan ketik resi manual.",
        );
      }
    },
    [debouncedResi, refetch],
  );

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    submitSearch(inputValue);
  };

  const playScanFeedback = useCallback(() => {
    try {
      if (window.AudioContext) {
        const context = new window.AudioContext();
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        oscillator.frequency.value = 880;
        gain.gain.value = 0.08;
        oscillator.connect(gain);
        gain.connect(context.destination);
        oscillator.start();
        oscillator.stop(context.currentTime + 0.12);
        if (context.state === "suspended") void context.resume();
        oscillator.onended = () => void context.close();
      }
    } catch {
      // Audio feedback is optional when browser policies prevent WebAudio.
    }
    try {
      navigator.vibrate?.(60);
    } catch {
      // Vibration is optional and may be denied by the browser.
    }
  }, []);

  const handleScannedCode = useCallback(
    (code: string) => {
      const normalizedCode = code
        .split("")
        .filter((character) => {
          const value = character.charCodeAt(0);
          return value >= 32 && value !== 127;
        })
        .join("")
        .trim()
        .toUpperCase();
      const now = Date.now();
      const lastScan = lastScannedCodeRef.current;
      if (lastScan?.code === normalizedCode && now - lastScan.at < 1500) return;
      lastScannedCodeRef.current = { code: normalizedCode, at: now };
      playScanFeedback();
      setCameraOpen(false);
      submitSearch(code);
    },
    [playScanFeedback, submitSearch],
  );

  const handleImageSelected = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    setScanError("");
    setIsReadingImage(true);
    try {
      const barcode = await readBarcodeFromImage(file);
      if (!barcode) {
        setScanError("Barcode tidak terbaca. Coba foto lebih dekat dan terang, atau ketik manual.");
        return;
      }
      handleScannedCode(barcode);
    } catch {
      setScanError("Barcode tidak terbaca. Coba foto lebih dekat dan terang, atau ketik manual.");
    } finally {
      setIsReadingImage(false);
    }
  };

  const handleCloseCamera = useCallback(() => setCameraOpen(false), []);

  const handleOpenCamera = () => {
    setScanError("");
    setCameraOpen(true);
  };

  const triggerImagePicker = () => fileInputRef.current?.click();

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight">Cari Paket (Data Lengkap)</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Cari cepat berdasarkan nomor resi untuk menjawab pertanyaan konsumen di WhatsApp. Semua
            hasil menggabungkan database tracking dan Sheet aktif.
          </p>
        </div>
        {data?.lastSyncedAt && (
          <div className="inline-flex items-center gap-2 rounded-xl border border-border bg-card px-3.5 py-2 text-xs text-muted-foreground">
            <Clock className="size-3.5 text-gold-deep" />
            <span className="tabular-nums">
              Terakhir sinkron:{" "}
              <strong className="text-foreground">{formatSyncTime(data.lastSyncedAt)}</strong>
            </span>
          </div>
        )}
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <section className="flex items-center justify-between gap-4 rounded-2xl border border-border bg-card p-4">
          <div className="flex items-start gap-3">
            <Camera className="mt-0.5 size-5 shrink-0 text-primary" />
            <div>
              <h2 className="text-sm font-extrabold">Scan Kamera</h2>
              <p className="mt-1 text-xs text-muted-foreground">Arahkan ke barcode</p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleOpenCamera}
            className="rounded-lg bg-primary px-4 py-2 text-sm font-bold text-primary-foreground hover:bg-primary-deep"
          >
            Buka
          </button>
        </section>
        <section className="flex items-center justify-between gap-4 rounded-2xl border border-border bg-card p-4">
          <div className="flex items-start gap-3">
            <Image className="mt-0.5 size-5 shrink-0 text-primary" />
            <div>
              <h2 className="text-sm font-extrabold">Upload Gambar</h2>
              <p className="mt-1 text-xs text-muted-foreground">Foto barcode dari galeri</p>
            </div>
          </div>
          <button
            type="button"
            onClick={triggerImagePicker}
            disabled={isReadingImage}
            className="rounded-lg border border-border bg-background px-4 py-2 text-sm font-bold hover:bg-muted disabled:opacity-50"
          >
            {isReadingImage ? "Membaca..." : "Pilih"}
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            aria-label="Pilih gambar barcode"
            className="hidden"
            onChange={(event) => void handleImageSelected(event)}
          />
        </section>
      </div>

      {scanError && (
        <p
          role="alert"
          className="rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive"
        >
          {scanError}
        </p>
      )}

      {/* SEARCH FORM */}
      <form
        onSubmit={handleSubmit}
        className="rounded-2xl border border-border bg-card p-5 space-y-4"
      >
        <div className="flex flex-col gap-3 sm:flex-row">
          <div className="relative flex-1">
            <ScanBarcode className="pointer-events-none absolute left-4 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <input
              ref={inputRef}
              type="text"
              value={inputValue}
              onChange={(e) => {
                setInputValue(e.target.value);
                setScanError("");
              }}
              placeholder="Scan barcode atau ketik resi / 5 karakter terakhir resi"
              autoComplete="off"
              className="w-full rounded-xl border border-input bg-background py-3 pl-11 pr-4 font-mono text-sm outline-none transition-shadow focus:ring-2 focus:ring-ring"
            />
          </div>
          <button
            type="submit"
            disabled={!inputValue.trim() || isFetching}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-primary px-5 py-3 text-sm font-bold text-primary-foreground shadow-sm transition-colors hover:bg-primary-deep disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            {isFetching ? (
              <RefreshCw className="size-4 animate-spin" />
            ) : (
              <Search className="size-4" />
            )}
            <span>{isFetching ? "Mencari..." : "Cari Resi"}</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3 text-xs text-muted-foreground">
          <div className="flex items-center gap-2">
            <Info className="size-3.5 text-gold-deep shrink-0" />
            <span>
              Scan barcode atau ketik resi / 5 karakter terakhir resi.{" "}
              {includeAllHistory
                ? "Pencarian mencakup seluruh riwayat dari database tracking."
                : `Pencarian dibatasi ${data?.windowMonths ?? 3} bulan terakhir.`}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setIncludeAllHistory((v) => !v)}
            className="font-bold text-primary hover:underline whitespace-nowrap shrink-0"
          >
            {includeAllHistory
              ? `Batasi ke ${data?.windowMonths ?? 3} bulan`
              : "Perluas ke seluruh riwayat"}
          </button>
        </div>
      </form>

      {/* STATES */}
      {!debouncedResi && (
        <div className="flex min-h-[260px] flex-col items-center justify-center rounded-2xl border border-dashed border-border bg-card/50 px-6 py-12 text-center">
          <ScanBarcode className="size-10 text-muted-foreground/60" />
          <h2 className="mt-4 text-base font-extrabold">Masukkan Nomor Resi</h2>
          <p className="mt-1 max-w-md text-sm text-muted-foreground">
            Ketik nomor resi lalu tekan Enter atau tunggu sejenak. Hasil akan menampilkan nama
            pelanggan, lokasi gudang, tanggal tiba, berat, dan status terkini.
          </p>
        </div>
      )}

      {debouncedResi && isFetching && (
        <div className="space-y-3" aria-busy="true">
          <div className="h-36 animate-pulse rounded-2xl border border-border bg-muted/50" />
        </div>
      )}

      {debouncedResi && !isFetching && error && (
        <div className="flex items-start gap-3 rounded-2xl border border-destructive/30 bg-destructive/10 p-5 text-sm text-destructive">
          <AlertTriangle className="mt-0.5 size-5 shrink-0" />
          <div>
            <p className="font-bold">Terjadi Kendala Pencarian</p>
            <p className="mt-1">{error instanceof Error ? error.message : "Gagal memuat data."}</p>
          </div>
        </div>
      )}

      {debouncedResi && !isFetching && !error && data && data.results.length === 0 && (
        <div className="flex min-h-[240px] flex-col items-center justify-center rounded-2xl border border-dashed border-border bg-card px-6 py-10 text-center">
          <Package className="size-10 text-muted-foreground/60" />
          <h2 className="mt-4 text-base font-extrabold">
            {data.matchType === "group"
              ? data.groupInfo?.foundCount === 0
                ? "Paket dalam Grup Tidak Ditemukan"
                : "Paket Grup di Luar Rentang"
              : "Resi Tidak Ditemukan"}
          </h2>
          <p className="mt-1 max-w-md text-sm text-muted-foreground">
            {data.matchType === "group" ? (
              data.groupInfo?.foundCount === 0 ? (
                (data.message ?? "Paket dalam grup ini tidak ditemukan di database tracking.")
              ) : (
                "Paket ditemukan di database tracking, tetapi tidak termasuk dalam jendela pencarian."
              )
            ) : (
              <>
                Nomor resi{" "}
                <span className="font-mono font-bold text-foreground">{debouncedResi}</span> tidak
                ditemukan dalam data{" "}
                {includeAllHistory ? "seluruh riwayat." : `${data.windowMonths} bulan terakhir.`}
              </>
            )}
          </p>
          {data.matchType === "group" && !!data.groupInfo?.missingIds.length && (
            <p className="mt-2 text-sm font-semibold text-amber-800 dark:text-amber-200">
              {data.groupInfo.missingIds.length} dari {data.groupInfo.requestedCount} paket dalam
              grup tidak ditemukan
            </p>
          )}
          {data.matchType === "group" && data.groupInfo?.truncated && (
            <p className="mt-2 text-sm font-semibold text-amber-800 dark:text-amber-200">
              Kode grup memuat lebih dari 200 ID; hanya 200 ID pertama diproses.
            </p>
          )}
          {data.excludedByWindowCount > 0 && !includeAllHistory && (
            <button
              type="button"
              onClick={() => setIncludeAllHistory(true)}
              className="mt-4 rounded-xl bg-primary px-4 py-2 text-xs font-bold text-primary-foreground hover:bg-primary-deep"
            >
              Ditemukan {data.excludedByWindowCount} data lama di luar rentang — Perluas Pencarian
            </button>
          )}
        </div>
      )}

      {debouncedResi && !isFetching && !error && data && data.results.length > 0 && (
        <div className="space-y-4">
          {data.matchType === "group" && (
            <div className="space-y-2">
              <div className="rounded-xl border border-primary/30 bg-primary/5 px-4 py-3 text-sm font-bold text-foreground">
                Grup: {data.results.length} paket · {groupCustomerName} · {groupServiceType}
              </div>
              {!!data.groupInfo?.missingIds.length && (
                <p
                  role="status"
                  className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200"
                >
                  {data.groupInfo.missingIds.length} dari {data.groupInfo.requestedCount} paket
                  dalam grup tidak ditemukan
                </p>
              )}
              {data.groupInfo?.truncated && (
                <p
                  role="status"
                  className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200"
                >
                  Kode grup memuat lebih dari 200 ID; hanya 200 ID pertama diproses.
                </p>
              )}
            </div>
          )}
          {data.matchType === "suffix" && (
            <div className="rounded-xl border border-sky-300 bg-sky-50 px-4 py-3 text-sm font-bold text-sky-950 dark:border-sky-500/30 dark:bg-sky-500/10 dark:text-sky-200">
              Cocok berdasarkan 5 karakter terakhir
            </div>
          )}
          {data.isAmbiguous && (
            <div className="flex items-start gap-3 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
              <AlertTriangle className="mt-0.5 size-5 shrink-0 text-amber-600 dark:text-amber-300" />
              <div>
                <p className="font-extrabold">
                  Ditemukan {data.results.length} kandidat resi yang cocok
                </p>
                <p className="mt-0.5 text-xs">
                  Satu nomor resi terdeteksi pada beberapa pelanggan/sumber (
                  {data.distinctCustomers.join(", ") || "Multi-sumber"}). Semua kandidat ditampilkan
                  agar admin dapat memastikan pemilik paket yang benar.
                </p>
              </div>
            </div>
          )}

          {data.excludedByWindowCount > 0 && !includeAllHistory && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-muted/40 px-4 py-2.5 text-xs text-muted-foreground">
              <span>
                Terdapat {data.excludedByWindowCount} arsip lama dengan resi sama di luar jendela{" "}
                {data.windowMonths} bulan.
              </span>
              <button
                type="button"
                onClick={() => setIncludeAllHistory(true)}
                className="font-bold text-primary hover:underline"
              >
                Tampilkan juga arsip lama
              </button>
            </div>
          )}

          <div className="space-y-4">
            {data.results.map((pkg) => (
              <article
                key={pkg.id}
                className="rounded-2xl border border-border bg-card overflow-hidden"
              >
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-muted/40 px-5 py-4">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-muted-foreground">
                      {pkg.serviceType} · Sumber: {pkg.sourceName}
                    </p>
                    <h2 className="mt-0.5 font-mono text-lg font-extrabold tracking-tight text-foreground">
                      {pkg.resi}
                    </h2>
                  </div>
                  <span
                    className={`inline-flex items-center rounded-lg border px-3 py-1.5 text-xs font-bold ${getStatusClasses(pkg.status)}`}
                  >
                    {pkg.status}
                  </span>
                </div>

                <div className="grid gap-4 p-5 sm:grid-cols-2 lg:grid-cols-3">
                  <InfoCell
                    icon={UserRound}
                    label="Nama Pelanggan"
                    value={pkg.customerName || "-"}
                  />
                  <InfoCell
                    icon={MapPin}
                    label="Lokasi Gudang"
                    value={pkg.warehouseLocation || "-"}
                  />
                  <InfoCell
                    icon={CalendarDays}
                    label="Tanggal Tiba / Diterima di Gudang"
                    value={pkg.warehouseArrivedAt || "-"}
                    mono
                  />
                  <InfoCell
                    icon={Package}
                    label="Jenis Layanan & Rute"
                    value={pkg.route ? `${pkg.serviceType} (${pkg.route})` : pkg.serviceType}
                  />
                  <InfoCell
                    icon={Weight}
                    label="Berat Paket"
                    value={
                      pkg.weight
                        ? pkg.weight.toLowerCase().includes("kg")
                          ? pkg.weight
                          : `${pkg.weight} Kg`
                        : "-"
                    }
                    mono
                  />
                  <InfoCell
                    icon={Wallet}
                    label="Ongkir / Nominal (Internal)"
                    value={formatRupiahDisplay(pkg.price)}
                    mono
                  />
                </div>

                {(pkg.notes || pkg.lastUpdated) && (
                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border bg-muted/20 px-5 py-3 text-xs text-muted-foreground">
                    <span className="inline-flex items-center gap-1.5">
                      <FileText className="size-3.5" />
                      Catatan: <strong className="text-foreground">{pkg.notes || "-"}</strong>
                    </span>
                    <span className="tabular-nums">
                      Update: {pkg.lastUpdated || "-"} · Sinkron: {formatSyncTime(pkg.syncedAt)}
                    </span>
                  </div>
                )}
              </article>
            ))}
          </div>
        </div>
      )}
      {cameraOpen && (
        <BarcodeScanDialog onClose={handleCloseCamera} onDetected={handleScannedCode} />
      )}
    </div>
  );
}

function InfoCell({
  icon: Icon,
  label,
  value,
  mono = false,
}: {
  icon: typeof UserRound;
  label: string;
  value: string;
  mono?: boolean;
}) {
  return (
    <div className="rounded-xl border border-border/70 bg-background px-4 py-3">
      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Icon className="size-3.5 text-gold-deep shrink-0" />
        <span>{label}</span>
      </div>
      <p
        className={`mt-1 break-words text-sm font-bold text-foreground ${mono ? "tabular-nums" : ""}`}
      >
        {value}
      </p>
    </div>
  );
}
