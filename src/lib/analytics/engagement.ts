import {
  marketplaceSignalSurfaces,
  type MarketplaceSignalSurface,
} from "./signals";

export const marketplaceEngagementDevices = [
  "phone",
  "tablet",
  "desktop",
  "unknown",
] as const;

export type MarketplaceEngagementDevice =
  (typeof marketplaceEngagementDevices)[number];

export const engagementDeviceLabels: Record<
  MarketplaceEngagementDevice,
  string
> = {
  phone: "Phone",
  tablet: "Tablet",
  desktop: "Desktop",
  unknown: "Unknown",
};

export const engagementMetrics = {
  all: "All activity",
  page_view: "Page views",
  intentional: "Searches and actions",
} as const;

export type EngagementMetric = keyof typeof engagementMetrics;
export type EngagementSurface = MarketplaceSignalSurface | "all";

export const engagementWeekdays = [
  { short: "Mon", label: "Monday" },
  { short: "Tue", label: "Tuesday" },
  { short: "Wed", label: "Wednesday" },
  { short: "Thu", label: "Thursday" },
  { short: "Fri", label: "Friday" },
  { short: "Sat", label: "Saturday" },
  { short: "Sun", label: "Sunday" },
] as const;

export function parseEngagementFilters(metric: unknown, surface: unknown) {
  return {
    metric:
      typeof metric === "string" && Object.hasOwn(engagementMetrics, metric)
        ? (metric as EngagementMetric)
        : ("all" as const),
    surface:
      marketplaceSignalSurfaces.find((key) => key === surface) ??
      ("all" as const),
  };
}

const hourFormat = new Intl.DateTimeFormat("en-KE", {
  hour: "numeric",
  hour12: true,
  timeZone: "UTC",
});

export function formatEngagementHour(hour: number) {
  return hourFormat.format(new Date(Date.UTC(2000, 0, 1, hour)));
}
