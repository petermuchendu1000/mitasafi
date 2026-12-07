import type { AdminAnalyticsFilters } from "@/lib/services/admin-analytics";

export const analyticsPath = "/admin/analytics";

export function analyticsHref(filters: AdminAnalyticsFilters) {
  if (filters.period === "30") return analyticsPath;
  const params = new URLSearchParams({ period: filters.period });
  if (filters.period === "custom") {
    if (filters.from) params.set("from", filters.from);
    if (filters.to) params.set("to", filters.to);
  }
  return `${analyticsPath}?${params}`;
}

const months = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];
const number = new Intl.NumberFormat("en-KE");
const compact = new Intl.NumberFormat("en-KE", {
  notation: "compact",
  maximumFractionDigits: 2,
});
const currency = new Intl.NumberFormat("en-KE", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function fullDateRange(from: string, to: string) {
  // ICU date-range spacing differs between Node and Chromium. Use the same
  // labels on both to keep the interactive charts hydrated after navigation.
  const toYear = to.slice(0, 4);
  const end = `${axisDate(to)} ${toYear}`;
  if (from === to) return end;
  if (from.slice(0, 7) === to.slice(0, 7))
    return `${Number(from.slice(8))}–${end}`;
  if (from.slice(0, 4) === toYear) return `${axisDate(from)}–${end}`;
  return `${axisDate(from)} ${from.slice(0, 4)} – ${end}`;
}

export function axisDate(day: string) {
  return `${Number(day.slice(8))} ${months[Number(day.slice(5, 7)) - 1]}`;
}

export function formatCount(value: number) {
  return number.format(value);
}

export function formatCompact(value: number) {
  return compact.format(value);
}

export function formatKes(value: number) {
  return `KES ${currency.format(value)}`;
}
