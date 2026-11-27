import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import {
  INTERNAL_PDF_COLUMNS,
  type NormalizedPackage,
  type PdfColumnKey,
  PUBLIC_PDF_COLUMNS,
} from "./tracking";

export type PdfOrientationMode = "auto" | "portrait" | "landscape";

export function determinePdfOrientation(
  columnCount: number,
  mode: PdfOrientationMode = "auto",
): "portrait" | "landscape" {
  if (mode === "portrait" || mode === "landscape") {
    return mode;
  }
  return columnCount >= 6 ? "landscape" : "portrait";
}

export function sanitizeExportColumns(
  columns: PdfColumnKey[],
  allowInternal: boolean,
): PdfColumnKey[] {
  const validKeys = new Set<PdfColumnKey>([
    ...PUBLIC_PDF_COLUMNS.map((c) => c.key),
    ...(allowInternal ? INTERNAL_PDF_COLUMNS.map((c) => c.key) : []),
  ]);
  const deduped = Array.from(new Set(columns)).filter((key) => validKeys.has(key));
  return deduped;
}

export function buildPdfFilename(service: string, fromDate: string, toDate: string): string {
  const cleanService = (service && service !== "all" ? service : "Semua-Layanan")
    .trim()
    .replace(/\s+/g, "-")
    .replace(/[^a-zA-Z0-9_-]/g, "");
  const cleanFrom = fromDate.trim() || "awal";
  const cleanTo = toDate.trim() || new Date().toISOString().slice(0, 10);
  if (fromDate.trim() && toDate.trim()) {
    return `${cleanService}_${cleanFrom}_sd_${cleanTo}.pdf`;
  }
  return `${cleanService}_${cleanTo}.pdf`;
}

export function formatWitTimestamp(date = new Date()): string {
  return `${new Intl.DateTimeFormat("id-ID", {
    day: "2-digit",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Asia/Jayapura",
  }).format(date)} WIT`;
}

function getColumnLabel(key: PdfColumnKey): string {
  const all = [...PUBLIC_PDF_COLUMNS, ...INTERNAL_PDF_COLUMNS];
  return all.find((c) => c.key === key)?.label ?? key;
}

function formatRupiahText(raw: string | null): string {
  if (!raw) return "-";
  const num = Number(String(raw).replace(/[^0-9.-]/g, ""));
  if (!Number.isFinite(num) || num <= 0) return raw;
  return new Intl.NumberFormat("id-ID", {
    style: "currency",
    currency: "IDR",
    maximumFractionDigits: 0,
  }).format(num);
}

function formatCellValue(pkg: NormalizedPackage, key: PdfColumnKey): string {
  switch (key) {
    case "customerName":
      return pkg.customerName || "-";
    case "resi":
      return pkg.resi || "-";
    case "warehouseArrivedAt":
      return pkg.warehouseArrivedAt || "-";
    case "serviceType":
      return pkg.serviceType || "-";
    case "weight":
      return pkg.weight
        ? pkg.weight.toLowerCase().includes("kg")
          ? pkg.weight
          : `${pkg.weight} Kg`
        : "-";
    case "status":
      return pkg.status;
    case "warehouseLocation":
      return pkg.warehouseLocation || "-";
    case "notes":
      return pkg.notes || "-";
    case "price":
      return formatRupiahText(pkg.price);
    default:
      return "-";
  }
}

async function loadImageAsDataUrl(url: string): Promise<string | null> {
  if (!url || typeof window === "undefined") return null;
  if (url.startsWith("data:image/")) return url;

  try {
    const response = await fetch(url);
    if (!response.ok) return null;
    const blob = await response.blob();
    return await new Promise<string | null>((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(typeof reader.result === "string" ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

export interface GeneratePackagesPdfOptions {
  packages: NormalizedPackage[];
  columns: PdfColumnKey[];
  allowInternal: boolean;
  orientationMode: PdfOrientationMode;
  serviceLabel: string;
  fromDate: string;
  toDate: string;
  logoUrl?: string;
}

export async function generatePackagesPdf(
  options: GeneratePackagesPdfOptions,
): Promise<{ filename: string; orientation: "portrait" | "landscape"; columnCount: number }> {
  const safeColumns = sanitizeExportColumns(options.columns, options.allowInternal);
  if (safeColumns.length === 0) {
    throw new Error("Pilih minimal 1 kolom untuk diekspor ke PDF.");
  }

  const orientation = determinePdfOrientation(safeColumns.length, options.orientationMode);
  const doc = new jsPDF({
    orientation,
    unit: "mm",
    format: "a4",
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 14;
  const generatedAtWit = formatWitTimestamp(new Date());

  // Optional logo on top left
  let textStartX = marginX;
  const logoDataUrl = options.logoUrl ? await loadImageAsDataUrl(options.logoUrl) : null;
  if (logoDataUrl) {
    try {
      doc.addImage(logoDataUrl, "PNG", marginX, 12, 14, 14);
      textStartX = marginX + 18;
    } catch {
      // Fallback silently if logo image format isn't supported by jsPDF
    }
  }

  // Brand Title
  doc.setFont("helvetica", "bold");
  doc.setFontSize(16);
  doc.setTextColor(153, 27, 27); // Brand crimson
  doc.text("JASTIP ANGGUN JAYA", textStartX, 18);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  doc.setTextColor(71, 85, 105);
  doc.text(
    "Laporan Daftar Paket Pengiriman · Jakarta · Surabaya · Makassar -> Manokwari",
    textStartX,
    23.5,
  );

  // Period & Summary Line
  const serviceText =
    options.serviceLabel && options.serviceLabel !== "all" ? options.serviceLabel : "Semua Layanan";
  const periodText =
    options.fromDate || options.toDate
      ? `${options.fromDate || "Awal"} s/d ${options.toDate || "Sekarang"}`
      : "Semua Tanggal";

  doc.setDrawColor(217, 167, 74); // Brand gold line
  doc.setLineWidth(0.6);
  doc.line(marginX, 29, pageWidth - marginX, 29);

  doc.setFontSize(9);
  doc.setTextColor(30, 41, 59);
  doc.text(`Layanan: ${serviceText}`, marginX, 34.5);
  doc.text(`Periode Data: ${periodText}`, marginX, 39.5);

  doc.text(`Total Paket: ${options.packages.length} paket`, pageWidth - marginX, 34.5, {
    align: "right",
  });
  doc.text(`Dicetak: ${generatedAtWit}`, pageWidth - marginX, 39.5, {
    align: "right",
  });

  if (options.allowInternal && safeColumns.includes("price")) {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8);
    doc.setTextColor(180, 83, 9);
    doc.text("DOKUMEN INTERNAL — JANGAN DIBAGIKAN KE PUBLIK", marginX, 44.5);
  }

  const head = [["No", ...safeColumns.map(getColumnLabel)]];
  const body = options.packages.map((pkg, idx) => [
    String(idx + 1),
    ...safeColumns.map((colKey) => formatCellValue(pkg, colKey)),
  ]);

  autoTable(doc, {
    startY: options.allowInternal && safeColumns.includes("price") ? 48 : 44,
    head,
    body,
    showHead: "everyPage",
    margin: { left: marginX, right: marginX, bottom: 18 },
    theme: "striped",
    styles: {
      font: "helvetica",
      fontSize: safeColumns.length >= 6 ? 8 : 9,
      cellPadding: 2.5,
      textColor: [30, 41, 59],
      overflow: "linebreak",
    },
    headStyles: {
      fillColor: [153, 27, 27],
      textColor: [255, 255, 255],
      fontStyle: "bold",
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    columnStyles: {
      0: { cellWidth: 11, halign: "center" },
    },
    didDrawPage: () => {
      const pageCount = doc.getNumberOfPages();
      const currentPage = doc.getCurrentPageInfo().pageNumber;
      doc.setFont("helvetica", "normal");
      doc.setFontSize(8);
      doc.setTextColor(100, 116, 139);
      doc.text(
        `Jastip Anggun Jaya · Laporan Operasional (${generatedAtWit})`,
        marginX,
        pageHeight - 8,
      );
      doc.text(`Halaman ${currentPage} dari ${pageCount}`, pageWidth - marginX, pageHeight - 8, {
        align: "right",
      });
    },
  });

  const filename = buildPdfFilename(serviceText, options.fromDate, options.toDate);
  doc.save(filename);

  return {
    filename,
    orientation,
    columnCount: safeColumns.length,
  };
}
