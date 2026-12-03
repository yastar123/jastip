export const LARGE_EXPORT_WARNING_THRESHOLD = 2000;

export type ExportFilters = {
  service: string;
  from: string;
  to: string;
  warehouse: string;
  status: string;
  search: string;
};

export function hasUnappliedPackageFilters(draft: ExportFilters, applied: ExportFilters) {
  return (
    draft.service !== applied.service ||
    draft.from !== applied.from ||
    draft.to !== applied.to ||
    draft.warehouse !== applied.warehouse ||
    draft.status !== applied.status ||
    draft.search.trim() !== applied.search
  );
}

function formatFilterDate(isoDate: string, includeYear: boolean) {
  const date = new Date(`${isoDate}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime())) return isoDate;
  return new Intl.DateTimeFormat("id-ID", {
    day: "2-digit",
    month: "short",
    ...(includeYear ? { year: "numeric" } : {}),
    timeZone: "UTC",
  }).format(date);
}

export function formatAppliedFilterSummary(
  total: number,
  filters: ExportFilters,
  windowMonths: number,
  includeAllHistory: boolean,
) {
  let dateLabel: string;
  if (filters.from && filters.to) {
    const sameYear = filters.from.slice(0, 4) === filters.to.slice(0, 4);
    dateLabel = sameYear
      ? `${formatFilterDate(filters.from, false)}–${formatFilterDate(filters.to, false)} ${filters.to.slice(0, 4)}`
      : `${formatFilterDate(filters.from, true)}–${formatFilterDate(filters.to, true)}`;
  } else if (filters.from) {
    dateLabel = `Mulai ${formatFilterDate(filters.from, true)}`;
  } else if (filters.to) {
    dateLabel = `Sampai ${formatFilterDate(filters.to, true)}`;
  } else {
    dateLabel = includeAllHistory ? "Semua tanggal" : `Jendela ${windowMonths} bulan`;
  }

  const labels = [
    `Menampilkan ${total} paket`,
    dateLabel,
    filters.warehouse === "all" ? "Semua gudang" : filters.warehouse,
    filters.service === "all" ? "Semua layanan" : filters.service,
    filters.status === "all" ? "Semua status" : filters.status,
  ];
  if (filters.search) labels.push(`Cari: ${filters.search}`);
  return labels.join(" · ");
}

export function isLargePackageExport(total: number) {
  return total > LARGE_EXPORT_WARNING_THRESHOLD;
}
