import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Plus,
  RefreshCw,
  PlugZap,
  Archive,
  Pencil,
  Power,
  Save,
  CheckCircle2,
  AlertTriangle,
  Database,
  Clock,
  Sliders,
} from "lucide-react";
import { toast } from "sonner";
import { getAuthToken } from "@/lib/auth-context";
import {
  type AppOperationalSettings,
  type DataSourceColumnMapping,
  type DataSourceRecord,
  type DataSourceType,
} from "@/lib/tracking";

type DataSourceTestResult = {
  ok: boolean;
  message: string;
  rowCount: number;
  detectedHeaders: string[];
  missingColumns: string[];
  sampleRows: Array<{ resi: string; customerName: string; date: string | null; status: string }>;
};

type FormState = {
  id?: string;
  name: string;
  serviceType: string;
  warehouseLocation: string;
  sourceType: DataSourceType;
  weightUnit: "gram" | "kg" | "auto";
  sourceUrl: string;
  spreadsheetId: string;
  sheetGid: string;
  syncStartDate: string;
  notes: string;
  secretToken: string;
  isActive: boolean;
  columnMapping: DataSourceColumnMapping;
};

const EMPTY_FORM: FormState = {
  name: "",
  serviceType: "Jastip Pelni",
  warehouseLocation: "Surabaya",
  sourceType: "google_sheets_csv",
  weightUnit: "kg",
  sourceUrl: "",
  spreadsheetId: "",
  sheetGid: "",
  syncStartDate: "",
  notes: "",
  secretToken: "",
  isActive: true,
  columnMapping: {
    resi: "Nomor Resi",
    customerName: "Nama Konsumen",
    warehouseArrivedAt: "Tanggal Masuk",
    serviceType: "Jenis Jastip",
    weight: "Berat",
    status: "Status",
    notes: "Keterangan",
  },
};

function authHeaders(): Record<string, string> {
  const token = getAuthToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

function formatWit(iso: string | null): string {
  if (!iso) return "Belum pernah";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${new Intl.DateTimeFormat("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Asia/Jayapura",
  }).format(d)} WIT`;
}

export function DataSourcesPanel() {
  const queryClient = useQueryClient();
  const [showArchived, setShowArchived] = useState(false);
  const [editingForm, setEditingForm] = useState<FormState | null>(null);
  const [testResults, setTestResults] = useState<Record<string, DataSourceTestResult>>({});
  const [busySourceId, setBusySourceId] = useState<string | null>(null);

  // Settings query
  const settingsQuery = useQuery({
    queryKey: ["owner-ops-settings"],
    queryFn: async () => {
      const res = await fetch("/api/admin/settings", { headers: authHeaders() });
      const json = (await res.json()) as {
        success: boolean;
        data?: AppOperationalSettings;
        error?: string;
      };
      if (!res.ok || !json.success || !json.data) {
        throw new Error(json.error || "Gagal memuat pengaturan operasional.");
      }
      return json.data;
    },
  });

  const [syncStartDate, setSyncStartDate] = useState("2026-09-01");
  const [searchWindowMonths, setSearchWindowMonths] = useState(3);
  const [applyWindowPublic, setApplyWindowPublic] = useState(false);

  useEffect(() => {
    if (settingsQuery.data) {
      setSyncStartDate(settingsQuery.data.syncStartDate);
      setSearchWindowMonths(settingsQuery.data.searchWindowMonths);
      setApplyWindowPublic(settingsQuery.data.applySearchWindowToPublic);
    }
  }, [settingsQuery.data]);

  const saveSettingsMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch("/api/admin/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({
          syncStartDate,
          searchWindowMonths: Number(searchWindowMonths),
          applySearchWindowToPublic: applyWindowPublic,
        }),
      });
      const json = (await res.json()) as { success: boolean; error?: string };
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Gagal menyimpan pengaturan.");
      }
    },
    onSuccess: () => {
      toast.success("Pengaturan sinkronisasi & rentang pencarian disimpan.");
      queryClient.invalidateQueries({ queryKey: ["owner-ops-settings"] });
      queryClient.invalidateQueries({ queryKey: ["owner-audit-logs"] });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Gagal menyimpan pengaturan.");
    },
  });

  // Data sources query
  const sourcesQuery = useQuery({
    queryKey: ["owner-data-sources", showArchived],
    queryFn: async () => {
      const res = await fetch(
        `/api/admin/data-sources${showArchived ? "?includeArchived=1" : ""}`,
        { headers: authHeaders() },
      );
      const json = (await res.json()) as {
        success: boolean;
        data?: DataSourceRecord[];
        error?: string;
      };
      if (!res.ok || !json.success || !json.data) {
        throw new Error(json.error || "Gagal memuat sumber data.");
      }
      return json.data;
    },
  });

  const saveSourceMutation = useMutation({
    mutationFn: async (form: FormState) => {
      const isEdit = Boolean(form.id);
      const url = isEdit
        ? `/api/admin/data-sources/${encodeURIComponent(form.id!)}`
        : "/api/admin/data-sources";
      const payload: Record<string, unknown> = {
        name: form.name,
        serviceType: form.serviceType,
        warehouseLocation: form.warehouseLocation,
        sourceType: form.sourceType,
        weightUnit: form.weightUnit,
        sourceUrl: form.sourceUrl,
        spreadsheetId: form.spreadsheetId,
        sheetGid: form.sheetGid,
        syncStartDate: form.syncStartDate.trim() || null,
        notes: form.notes,
        isActive: form.isActive,
        columnMapping: form.columnMapping,
      };
      if (form.secretToken.trim()) {
        payload.secretToken = form.secretToken.trim();
      }

      const res = await fetch(url, {
        method: isEdit ? "PUT" : "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify(payload),
      });
      const json = (await res.json()) as { success: boolean; error?: string };
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Gagal menyimpan sumber data.");
      }
    },
    onSuccess: () => {
      toast.success("Sumber data berhasil disimpan.");
      setEditingForm(null);
      queryClient.invalidateQueries({ queryKey: ["owner-data-sources"] });
      queryClient.invalidateQueries({ queryKey: ["owner-audit-logs"] });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Gagal menyimpan sumber data.");
    },
  });

  const handleTestConnection = async (sourceId: string) => {
    setBusySourceId(sourceId);
    try {
      const res = await fetch(`/api/admin/data-sources/${encodeURIComponent(sourceId)}/test`, {
        method: "POST",
        headers: authHeaders(),
      });
      const json = (await res.json()) as {
        success: boolean;
        data?: DataSourceTestResult;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(json.error || "Tes koneksi gagal.");
      }
      if (json.data) {
        setTestResults((prev) => ({ ...prev, [sourceId]: json.data! }));
        if (json.data.ok) {
          toast.success(json.data.message);
        } else {
          toast.error(json.data.message);
        }
      }
      queryClient.invalidateQueries({ queryKey: ["owner-audit-logs"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Tes koneksi gagal.");
    } finally {
      setBusySourceId(null);
    }
  };

  const handleSyncSource = async (sourceId: string) => {
    setBusySourceId(sourceId);
    try {
      const res = await fetch(`/api/admin/data-sources/${encodeURIComponent(sourceId)}/sync`, {
        method: "POST",
        headers: authHeaders(),
      });
      const json = (await res.json()) as {
        success: boolean;
        data?: { message?: string; rowsValid?: number };
        error?: string;
      };
      if (!res.ok) {
        throw new Error(json.error || "Sinkronisasi gagal.");
      }
      if (json.success) {
        toast.success(json.data?.message || "Sinkronisasi berhasil.");
      } else {
        toast.error(json.data?.message || "Sinkronisasi selesai dengan error.");
      }
      queryClient.invalidateQueries({ queryKey: ["owner-data-sources"] });
      queryClient.invalidateQueries({ queryKey: ["owner-ops-settings"] });
      queryClient.invalidateQueries({ queryKey: ["owner-audit-logs"] });
      queryClient.invalidateQueries({ queryKey: ["admin-packages-filter"] });
      queryClient.invalidateQueries({ queryKey: ["admin-package-search"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Sinkronisasi gagal.");
    } finally {
      setBusySourceId(null);
    }
  };

  const handleToggleActive = async (source: DataSourceRecord) => {
    setBusySourceId(source.id);
    try {
      const res = await fetch(`/api/admin/data-sources/${encodeURIComponent(source.id)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ isActive: !source.isActive }),
      });
      const json = (await res.json()) as { success: boolean; error?: string };
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Gagal mengubah status sumber data.");
      }
      toast.success(source.isActive ? "Sumber data dinonaktifkan." : "Sumber data diaktifkan.");
      queryClient.invalidateQueries({ queryKey: ["owner-data-sources"] });
      queryClient.invalidateQueries({ queryKey: ["owner-audit-logs"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Gagal memperbarui sumber.");
    } finally {
      setBusySourceId(null);
    }
  };

  const handleArchiveSource = async (source: DataSourceRecord) => {
    if (
      !confirm(
        `Arsipkan sumber data "${source.name}"? Data cache dari sumber ini akan dihapus, tetapi Google Sheet aslinya tetap aman (read-only).`,
      )
    ) {
      return;
    }

    setBusySourceId(source.id);
    try {
      const res = await fetch(`/api/admin/data-sources/${encodeURIComponent(source.id)}`, {
        method: "DELETE",
        headers: authHeaders(),
      });
      const json = (await res.json()) as { success: boolean; error?: string };
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Gagal mengarsipkan sumber data.");
      }
      toast.info("Sumber data diarsipkan.");
      queryClient.invalidateQueries({ queryKey: ["owner-data-sources"] });
      queryClient.invalidateQueries({ queryKey: ["owner-audit-logs"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Gagal mengarsipkan.");
    } finally {
      setBusySourceId(null);
    }
  };

  const startEdit = (source: DataSourceRecord) => {
    setEditingForm({
      id: source.id,
      name: source.name,
      serviceType: source.serviceType,
      warehouseLocation: source.warehouseLocation,
      sourceType: source.sourceType,
      weightUnit: source.weightUnit ?? "kg",
      sourceUrl: source.sourceUrl,
      spreadsheetId: source.spreadsheetId,
      sheetGid: source.sheetGid,
      syncStartDate: source.syncStartDate ?? "",
      notes: source.notes,
      secretToken: "",
      isActive: source.isActive,
      columnMapping: { ...EMPTY_FORM.columnMapping, ...source.columnMapping },
    });
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight">
          Pengaturan Sumber Data & Sinkronisasi (OWNER)
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Kelola link Google Sheets/Apps Script, uji koneksi, tarik sinkronisasi paket, serta atur
          tanggal mulai dan rentang pencarian tanpa menyentuh kode.
        </p>
      </div>

      {/* GLOBAL SYNC & SEARCH WINDOW SETTINGS */}
      <div className="rounded-2xl border border-border bg-card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Sliders className="size-4 text-primary" />
            <h2 className="text-base font-extrabold">Batas Tanggal & Rentang Pencarian</h2>
          </div>
          {settingsQuery.data?.lastGlobalSyncAt && (
            <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground tabular-nums">
              <Clock className="size-3.5 text-gold-deep" />
              Sinkron global: {formatWit(settingsQuery.data.lastGlobalSyncAt)}
            </span>
          )}
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="text-xs font-bold uppercase text-muted-foreground">
              Tanggal Mulai Sinkronisasi (Global)
            </label>
            <input
              type="date"
              value={syncStartDate}
              onChange={(e) => setSyncStartDate(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-input bg-background px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-ring"
            />
            <p className="mt-1 text-xs text-muted-foreground">
              Data dengan tanggal sebelum tanggal ini dilewati saat sinkronisasi (mis. data hingga
              Agustus 2026 ke bawah yang sudah dibagikan ke pelanggan).
            </p>
          </div>

          <div>
            <label className="text-xs font-bold uppercase text-muted-foreground">
              Rentang Pencarian Admin (Bulan ke Belakang)
            </label>
            <input
              type="number"
              min={1}
              max={120}
              value={searchWindowMonths}
              onChange={(e) => setSearchWindowMonths(Number(e.target.value) || 3)}
              className="mt-1.5 w-full rounded-xl border border-input bg-background px-3.5 py-2.5 text-sm tabular-nums outline-none focus:ring-2 focus:ring-ring"
            />
            <p className="mt-1 text-xs text-muted-foreground">
              Default 3 bulan. Admin tetap punya opsi perluas sekali klik jika mencari arsip lama.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 border-t border-border pt-3">
          <label className="flex cursor-pointer items-center gap-2.5 text-xs font-semibold text-foreground">
            <input
              type="checkbox"
              checked={applyWindowPublic}
              onChange={(e) => setApplyWindowPublic(e.target.checked)}
              className="size-4 accent-primary"
            />
            <span>
              Terapkan juga rentang {searchWindowMonths} bulan ini ke halaman pelacakan publik
              (default: nonaktif)
            </span>
          </label>

          <button
            type="button"
            disabled={saveSettingsMutation.isPending}
            onClick={() => saveSettingsMutation.mutate()}
            className="inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2 text-xs font-bold text-primary-foreground shadow-sm hover:bg-primary-deep disabled:opacity-50"
          >
            <Save className="size-3.5" />
            <span>{saveSettingsMutation.isPending ? "Menyimpan..." : "Simpan Pengaturan"}</span>
          </button>
        </div>
      </div>

      {/* ADD / EDIT DATA SOURCE FORM */}
      {editingForm && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            saveSourceMutation.mutate(editingForm);
          }}
          className="rounded-2xl border border-primary/40 bg-card p-6 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-base font-extrabold">
              {editingForm.id ? "Ubah Sumber Data" : "Tambah Sumber Data Baru"}
            </h2>
            <button
              type="button"
              onClick={() => setEditingForm(null)}
              className="text-xs font-bold text-muted-foreground hover:text-foreground"
            >
              Tutup
            </button>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="text-xs font-bold uppercase text-muted-foreground">
                Nama Sumber Data
              </label>
              <input
                required
                value={editingForm.name}
                onChange={(e) => setEditingForm({ ...editingForm, name: e.target.value })}
                placeholder="Contoh: Jastip Pelni Surabaya"
                className="mt-1.5 w-full rounded-xl border border-input bg-background px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-ring"
              />
            </div>

            <div>
              <label className="text-xs font-bold uppercase text-muted-foreground">
                Tipe Sumber Data
              </label>
              <select
                value={editingForm.sourceType}
                onChange={(e) =>
                  setEditingForm({ ...editingForm, sourceType: e.target.value as DataSourceType })
                }
                className="mt-1.5 w-full rounded-xl border border-input bg-background px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-ring"
              >
                <option value="google_sheets_csv">Google Sheets (CSV Publik)</option>
                <option value="google_sheets_api">Google Sheets API</option>
                <option value="apps_script">Google Apps Script Web App</option>
                <option value="google_drive">Google Drive Link</option>
              </select>
            </div>

            <div>
              <label className="text-xs font-bold uppercase text-muted-foreground">
                Layanan Terkait
              </label>
              <input
                required
                value={editingForm.serviceType}
                onChange={(e) => setEditingForm({ ...editingForm, serviceType: e.target.value })}
                placeholder="Contoh: Jastip Pelni"
                className="mt-1.5 w-full rounded-xl border border-input bg-background px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-ring"
              />
            </div>

            <div>
              <label className="text-xs font-bold uppercase text-muted-foreground">
                Lokasi Gudang
              </label>
              <input
                required
                value={editingForm.warehouseLocation}
                onChange={(e) =>
                  setEditingForm({ ...editingForm, warehouseLocation: e.target.value })
                }
                placeholder="Jakarta / Surabaya / Makassar / Manokwari"
                className="mt-1.5 w-full rounded-xl border border-input bg-background px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-ring"
              />
            </div>
            <div>
              <label className="text-xs font-bold uppercase text-muted-foreground">
                Satuan Berat
              </label>
              <select
                value={editingForm.weightUnit}
                onChange={(e) =>
                  setEditingForm({
                    ...editingForm,
                    weightUnit: e.target.value as FormState["weightUnit"],
                  })
                }
                className="mt-1.5 w-full rounded-xl border border-input bg-background px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-ring"
              >
                <option value="gram">Gram</option>
                <option value="kg">Kg</option>
                <option value="auto">Otomatis (&lt; 10 kg, selain itu gram)</option>
              </select>
              <p className="mt-1 text-[11px] text-muted-foreground">
                Satuan ini dipakai untuk mengubah berat ke kg saat sinkron. Sinkron ulang sumber
                yang cache-nya sudah ada agar berat lama ikut dikonversi.
              </p>
            </div>
          </div>

          <div>
            <label className="text-xs font-bold uppercase text-muted-foreground">
              URL Google Sheets / Drive / Apps Script (HTTPS Domain Google)
            </label>
            <input
              required
              type="url"
              value={editingForm.sourceUrl}
              onChange={(e) => setEditingForm({ ...editingForm, sourceUrl: e.target.value })}
              placeholder="https://docs.google.com/spreadsheets/d/.../edit?gid=..."
              className="mt-1.5 w-full rounded-xl border border-input bg-background px-3.5 py-2.5 font-mono text-xs outline-none focus:ring-2 focus:ring-ring"
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="text-xs font-bold uppercase text-muted-foreground">
                GID / Tab (Opsional)
              </label>
              <input
                value={editingForm.sheetGid}
                onChange={(e) => setEditingForm({ ...editingForm, sheetGid: e.target.value })}
                placeholder="Otomatis dari URL"
                className="mt-1.5 w-full rounded-xl border border-input bg-background px-3 py-2 text-xs font-mono outline-none"
              />
            </div>
            <div>
              <label className="text-xs font-bold uppercase text-muted-foreground">
                Tanggal Mulai Sinkron Khusus
              </label>
              <input
                type="date"
                value={editingForm.syncStartDate}
                onChange={(e) => setEditingForm({ ...editingForm, syncStartDate: e.target.value })}
                className="mt-1.5 w-full rounded-xl border border-input bg-background px-3 py-2 text-xs outline-none"
              />
            </div>
            <div>
              <label className="text-xs font-bold uppercase text-muted-foreground">
                Token Rahasia (Opsional / Dimasker)
              </label>
              <input
                type="password"
                value={editingForm.secretToken}
                onChange={(e) => setEditingForm({ ...editingForm, secretToken: e.target.value })}
                placeholder={editingForm.id ? "Kosongkan jika tidak ganti" : "Jika butuh token"}
                className="mt-1.5 w-full rounded-xl border border-input bg-background px-3 py-2 text-xs outline-none"
              />
            </div>
          </div>

          {/* Column Mapping */}
          <div className="border-t border-border pt-3 space-y-2">
            <p className="text-xs font-bold uppercase text-muted-foreground">
              Mapping Nama Kolom Sumber (Sesuai Header Sheet)
            </p>
            <div className="grid gap-2.5 sm:grid-cols-4">
              {(
                [
                  ["resi", "Kolom Resi"],
                  ["customerName", "Kolom Nama"],
                  ["warehouseArrivedAt", "Kolom Tanggal"],
                  ["serviceType", "Kolom Layanan"],
                  ["weight", "Kolom Berat"],
                  ["status", "Kolom Status"],
                  ["warehouseLocation", "Kolom Lokasi"],
                  ["notes", "Kolom Catatan"],
                ] as const
              ).map(([field, label]) => (
                <div key={field}>
                  <label className="text-[11px] font-semibold text-muted-foreground">{label}</label>
                  <input
                    value={editingForm.columnMapping[field] ?? ""}
                    onChange={(e) =>
                      setEditingForm({
                        ...editingForm,
                        columnMapping: {
                          ...editingForm.columnMapping,
                          [field]: e.target.value,
                        },
                      })
                    }
                    className="mt-1 w-full rounded-lg border border-input bg-background px-2.5 py-1.5 text-xs outline-none"
                  />
                </div>
              ))}
            </div>
          </div>

          <div>
            <label className="text-xs font-bold uppercase text-muted-foreground">Keterangan</label>
            <input
              value={editingForm.notes}
              onChange={(e) => setEditingForm({ ...editingForm, notes: e.target.value })}
              placeholder="Catatan internal sumber data..."
              className="mt-1.5 w-full rounded-xl border border-input bg-background px-3.5 py-2 text-sm outline-none"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setEditingForm(null)}
              className="rounded-xl border border-border px-4 py-2 text-xs font-bold hover:bg-muted"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={saveSourceMutation.isPending}
              className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs font-bold text-primary-foreground hover:bg-primary-deep disabled:opacity-50"
            >
              <Save className="size-3.5" />
              <span>{saveSourceMutation.isPending ? "Menyimpan..." : "Simpan Sumber Data"}</span>
            </button>
          </div>
        </form>
      )}

      {/* SOURCES LIST HEADER */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <h2 className="text-base font-extrabold">Daftar Sumber Data Terhubung</h2>
          <label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground">
            <input
              type="checkbox"
              checked={showArchived}
              onChange={(e) => setShowArchived(e.target.checked)}
              className="size-3.5 accent-primary"
            />
            <span>Tampilkan arsip</span>
          </label>
        </div>

        <button
          type="button"
          onClick={() => setEditingForm({ ...EMPTY_FORM })}
          className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs font-bold text-primary-foreground shadow-sm hover:bg-primary-deep"
        >
          <Plus className="size-4" />
          <span>Tambah Sumber Data</span>
        </button>
      </div>

      {/* SOURCES LIST */}
      {sourcesQuery.isLoading ? (
        <div className="space-y-3">
          <div className="h-32 animate-pulse rounded-2xl bg-muted/60" />
          <div className="h-32 animate-pulse rounded-2xl bg-muted/60" />
        </div>
      ) : sourcesQuery.error ? (
        <div className="rounded-2xl border border-destructive/30 bg-destructive/10 p-5 text-sm text-destructive">
          {sourcesQuery.error instanceof Error
            ? sourcesQuery.error.message
            : "Gagal memuat daftar sumber data."}
        </div>
      ) : (sourcesQuery.data ?? []).length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border bg-card p-10 text-center">
          <Database className="mx-auto size-9 text-muted-foreground/60" />
          <p className="mt-3 text-sm font-bold">Belum ada sumber data aktif</p>
        </div>
      ) : (
        <div className="space-y-4">
          {(sourcesQuery.data ?? []).map((source) => {
            const isBusy = busySourceId === source.id;
            const testResult = testResults[source.id];

            return (
              <div
                key={source.id}
                className={`rounded-2xl border bg-card p-5 space-y-4 ${
                  source.isArchived
                    ? "border-dashed border-border opacity-60"
                    : source.isActive
                      ? "border-border"
                      : "border-amber-300/60 bg-amber-50/20 dark:bg-amber-950/10"
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-base font-extrabold text-foreground">{source.name}</h3>
                      <span
                        className={`rounded-md px-2 py-0.5 text-[11px] font-bold ${
                          source.isArchived
                            ? "bg-muted text-muted-foreground"
                            : source.isActive
                              ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300"
                              : "bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300"
                        }`}
                      >
                        {source.isArchived ? "Diarsipkan" : source.isActive ? "Aktif" : "Nonaktif"}
                      </span>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {source.serviceType} · Gudang {source.warehouseLocation} · Berat:{" "}
                      {source.weightUnit === "auto" ? "Otomatis" : (source.weightUnit ?? "kg")} ·{" "}
                      Tipe: <span className="font-mono">{source.sourceType}</span>
                      {source.hasSecretToken && (
                        <>
                          {" "}
                          · Token: <span className="font-mono">{source.maskedSecretToken}</span>
                        </>
                      )}
                    </p>
                    <p className="break-all font-mono text-[11px] text-muted-foreground">
                      {source.sourceUrl}
                    </p>
                  </div>

                  {!source.isArchived && (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleTestConnection(source.id)}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-background px-3 py-1.5 text-xs font-bold hover:bg-muted disabled:opacity-50"
                      >
                        <PlugZap className="size-3.5 text-gold-deep" />
                        <span>Tes Koneksi</span>
                      </button>

                      <button
                        type="button"
                        disabled={isBusy || !source.isActive}
                        onClick={() => handleSyncSource(source.id)}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-3 py-1.5 text-xs font-bold text-primary-foreground hover:bg-primary-deep disabled:opacity-50"
                      >
                        <RefreshCw className={`size-3.5 ${isBusy ? "animate-spin" : ""}`} />
                        <span>Sinkronisasi Data</span>
                      </button>

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleToggleActive(source)}
                        className="inline-flex items-center gap-1 rounded-xl border border-border px-2.5 py-1.5 text-xs font-bold hover:bg-muted"
                        title={source.isActive ? "Nonaktifkan" : "Aktifkan"}
                      >
                        <Power className="size-3.5" />
                        <span>{source.isActive ? "Nonaktifkan" : "Aktifkan"}</span>
                      </button>

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => startEdit(source)}
                        className="inline-flex items-center gap-1 rounded-xl border border-border px-2.5 py-1.5 text-xs font-bold hover:bg-muted"
                      >
                        <Pencil className="size-3.5" />
                        <span>Ubah</span>
                      </button>

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleArchiveSource(source)}
                        className="inline-flex items-center gap-1 rounded-xl border border-destructive/30 px-2.5 py-1.5 text-xs font-bold text-destructive hover:bg-destructive/10"
                      >
                        <Archive className="size-3.5" />
                        <span>Arsipkan</span>
                      </button>
                    </div>
                  )}
                </div>

                {/* SYNC METADATA ROW */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 text-xs text-muted-foreground tabular-nums">
                  <span>
                    Sinkron terakhir:{" "}
                    <strong className="text-foreground">{formatWit(source.lastSyncedAt)}</strong>
                  </span>
                  {source.lastSyncSummary && (
                    <span>
                      Dibaca: <strong>{source.lastSyncSummary.rowsRead}</strong> · Valid:{" "}
                      <strong className="text-emerald-600 dark:text-emerald-400">
                        {source.lastSyncSummary.rowsValid}
                      </strong>{" "}
                      · Dilewati: <strong>{source.lastSyncSummary.rowsSkipped}</strong> (sebelum tgl
                      mulai: {source.lastSyncSummary.rowsSkippedBeforeStartDate}) · Error:{" "}
                      <strong
                        className={
                          source.lastSyncSummary.rowsError > 0 ? "text-destructive" : undefined
                        }
                      >
                        {source.lastSyncSummary.rowsError}
                      </strong>
                    </span>
                  )}
                </div>

                {/* TEST CONNECTION DIAGNOSTIC RESULT */}
                {testResult && (
                  <div
                    className={`rounded-xl border p-4 text-xs space-y-2 ${
                      testResult.ok
                        ? "border-emerald-300 bg-emerald-50/70 text-emerald-950 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-100"
                        : "border-destructive/30 bg-destructive/10 text-destructive"
                    }`}
                  >
                    <div className="flex items-start gap-2 font-bold">
                      {testResult.ok ? (
                        <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-600" />
                      ) : (
                        <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                      )}
                      <span>{testResult.message}</span>
                    </div>
                    {testResult.detectedHeaders.length > 0 && (
                      <p>
                        Header terdeteksi:{" "}
                        <span className="font-mono">{testResult.detectedHeaders.join(", ")}</span>
                      </p>
                    )}
                    {testResult.missingColumns.length > 0 && (
                      <p className="font-semibold text-amber-700 dark:text-amber-300">
                        Perhatian kolom disarankan belum terdeteksi:{" "}
                        {testResult.missingColumns.join(", ")}
                      </p>
                    )}
                    {testResult.sampleRows.length > 0 && (
                      <div className="pt-1">
                        <p className="font-bold">
                          Contoh {testResult.sampleRows.length} baris pertama:
                        </p>
                        <ul className="mt-1 space-y-0.5 font-mono text-[11px]">
                          {testResult.sampleRows.map((row, idx) => (
                            <li key={idx}>
                              {row.resi} · {row.customerName} · {row.date || "-"} · {row.status}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
