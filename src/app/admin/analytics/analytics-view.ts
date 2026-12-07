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

const date = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeZone: "UTC",
});
const shortDate = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});
const number = new Intl.NumberFormat("en-KE");
const compact = new Intl.NumberFormat("en-KE", {
  notation: "compact",
  maximumFractionDigits: 2,
});
const currency = new Intl.NumberFormat("en-KE", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

function asDate(day: string) {
  return new Date(`${day}T00:00:00Z`);
}

export function fullDateRange(from: string, to: string) {
  return date.formatRange(asDate(from), asDate(to));
}

export function axisDate(day: string) {
  return shortDate.format(asDate(day));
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
