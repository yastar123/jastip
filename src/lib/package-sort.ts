import type { NormalizedPackage } from "./tracking";

const customerNameCollator = new Intl.Collator("id", {
  sensitivity: "base",
  numeric: true,
});

export function comparePackagesByCustomerName(
  first: NormalizedPackage,
  second: NormalizedPackage,
): number {
  const firstName = first.customerName.trim();
  const secondName = second.customerName.trim();
  if (!firstName && secondName) return 1;
  if (firstName && !secondName) return -1;

  const customerComparison = customerNameCollator.compare(firstName, secondName);
  if (customerComparison !== 0) return customerComparison;

  const firstDate = first.warehouseArrivedAt ?? "";
  const secondDate = second.warehouseArrivedAt ?? "";
  const dateComparison = secondDate.localeCompare(firstDate);
  if (dateComparison !== 0) return dateComparison;

  return customerNameCollator.compare(first.resi, second.resi);
}
