import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { History, RefreshCw, ShieldCheck } from "lucide-react";
import { getAuthToken } from "@/lib/auth-context";
import { type AuditLogEntry } from "@/lib/tracking";

const ACTION_LABELS: Record<string, string> = {
  CREATE_DATA_SOURCE: "Tambah Sumber Data",
  UPDATE_DATA_SOURCE: "Ubah Sumber Data",
  ARCHIVE_DATA_SOURCE: "Arsipkan Sumber Data",
  TEST_DATA_SOURCE: "Tes Koneksi Sumber",
  SYNC_DATA_SOURCE: "Sinkronisasi Data",
  UPDATE_SETTINGS: "Ubah Pengaturan Sinkron/Cari",
  EXPORT_PDF: "Export Laporan PDF",
};

function formatWit(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return `${new Intl.DateTimeFormat("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
    timeZone: "Asia/Jayapura",
  }).format(date)} WIT`;
}

export function AuditLogsPanel() {
  const [actionFilter, setActionFilter] = useState("");

  const { data, isFetching, error, refetch } = useQuery({
    queryKey: ["owner-audit-logs", actionFilter],
    queryFn: async () => {
      const token = getAuthToken();
      const params = new URLSearchParams({ limit: "150" });
      if (actionFilter) params.set("action", actionFilter);

      const res = await fetch(`/api/admin/audit-logs?${params.toString()}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      const json = (await res.json()) as {
        success: boolean;
        data?: AuditLogEntry[];
        error?: string;
      };
      if (!res.ok || !json.success || !json.data) {
        throw new Error(json.error || "Gagal memuat riwayat perubahan.");
      }
      return json.data;
    },
  });

  const logs = data ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight">Riwayat Perubahan (Audit Log)</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Catatan aktivitas penting untuk perubahan sumber data, tes koneksi, sinkronisasi,
            pengaturan, dan ekspor laporan PDF (data rahasia dimasker otomatis).
          </p>
        </div>

        <div className="flex items-center gap-2">
          <select
            value={actionFilter}
            onChange={(e) => setActionFilter(e.target.value)}
            className="rounded-xl border border-input bg-card px-3 py-2 text-xs font-bold outline-none"
          >
            <option value="">Semua Aktivitas</option>
            {Object.entries(ACTION_LABELS).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => refetch()}
            disabled={isFetching}
            className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-card px-3.5 py-2 text-xs font-bold hover:bg-muted disabled:opacity-50"
          >
            <RefreshCw className={`size-3.5 ${isFetching ? "animate-spin" : ""}`} />
            <span>Muat Ulang</span>
          </button>
        </div>
      </div>

      <div className="rounded-2xl border border-border bg-card overflow-hidden">
        {isFetching && logs.length === 0 ? (
          <div className="p-6 space-y-2.5">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="h-10 animate-pulse rounded-lg bg-muted/60" />
            ))}
          </div>
        ) : error ? (
          <div className="p-6 text-sm text-destructive">
            {error instanceof Error ? error.message : "Gagal memuat audit log."}
          </div>
        ) : logs.length === 0 ? (
          <div className="flex min-h-[220px] flex-col items-center justify-center px-6 py-12 text-center">
            <History className="size-10 text-muted-foreground/60" />
            <h2 className="mt-3 text-base font-extrabold">Belum Ada Catatan Aktivitas</h2>
            <p className="mt-1 max-w-md text-xs text-muted-foreground">
              Setiap aksi tes koneksi, sinkronisasi data, perubahan sumber, atau export PDF akan
              tercatat otomatis di sini.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-border bg-muted/50 text-[11px] font-bold uppercase text-muted-foreground">
                <tr>
                  <th className="px-4 py-3">Waktu (WIT)</th>
                  <th className="px-4 py-3">Aktor</th>
                  <th className="px-4 py-3">Aksi</th>
                  <th className="px-4 py-3">Target</th>
                  <th className="px-4 py-3">Ringkasan Perubahan</th>
                  <th className="px-4 py-3">IP</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {logs.map((entry) => (
                  <tr key={entry.id} className="hover:bg-muted/30 align-top">
                    <td className="px-4 py-3 font-mono whitespace-nowrap tabular-nums text-muted-foreground">
                      {formatWit(entry.createdAt)}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <span className="font-bold text-foreground">{entry.actorEmail}</span>
                      <span className="ml-1.5 inline-flex items-center gap-0.5 rounded bg-secondary px-1.5 py-0.5 text-[10px] font-bold text-primary">
                        <ShieldCheck className="size-2.5" />
                        {entry.actorRole}
                      </span>
                    </td>
                    <td className="px-4 py-3 font-bold whitespace-nowrap">
                      {ACTION_LABELS[entry.action] || entry.action}
                    </td>
                    <td className="px-4 py-3 font-mono text-muted-foreground whitespace-nowrap">
                      {entry.target}
                    </td>
                    <td className="px-4 py-3 max-w-md">
                      {entry.beforeValue && (
                        <p className="truncate font-mono text-[11px] text-muted-foreground">
                          Sebelum: {JSON.stringify(entry.beforeValue)}
                        </p>
                      )}
                      {entry.afterValue && (
                        <p className="truncate font-mono text-[11px] text-foreground">
                          Sesudah: {JSON.stringify(entry.afterValue)}
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-3 font-mono text-muted-foreground whitespace-nowrap">
                      {entry.ipAddress || "-"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
