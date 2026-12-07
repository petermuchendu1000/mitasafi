import "server-only";

import { z } from "zod";
import { getVisitFields } from "@/lib/booking-time";
import { requireAdmin } from "@/lib/identity/require-admin";
import { sanitizeUUID } from "@/lib/security/sanitize";
import { createAdminClient } from "@/lib/supabase/admin";

export const adminAnalyticsPeriods = [
  { value: "7", label: "7 days" },
  { value: "30", label: "30 days" },
  { value: "90", label: "90 days" },
] as const;

type AnalyticsPeriod =
  | (typeof adminAnalyticsPeriods)[number]["value"]
  | "custom";

export type AdminAnalyticsFilters = {
  period: AnalyticsPeriod;
  from: string;
  to: string;
};

type FilterIssues = Partial<Record<keyof AdminAnalyticsFilters, string>>;
type AnalyticsQuery = Partial<Record<keyof AdminAnalyticsFilters, unknown>>;

const dayInMilliseconds = 24 * 60 * 60 * 1000;
const maximumRangeDays = 366;

function isCalendarDate(value: string) {
  if (!/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return (
    Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
  );
}

function addCalendarDays(date: string, days: number) {
  const instant = new Date(`${date}T00:00:00Z`);
  instant.setUTCDate(instant.getUTCDate() + days);
  return instant.toISOString().slice(0, 10);
}

function calendarDays(from: string, to: string) {
  return (Date.parse(to) - Date.parse(from)) / dayInMilliseconds + 1;
}

function isPreset(
  period: unknown,
): period is Exclude<AnalyticsPeriod, "custom"> {
  return adminAnalyticsPeriods.some(({ value }) => value === period);
}

export function readAdminAnalyticsFilters(
  query: AnalyticsQuery,
  now = new Date(),
): {
  filters: AdminAnalyticsFilters;
  issues: FilterIssues;
} {
  const today = getVisitFields(now).date;
  const hasDates = [query.from, query.to].some(
    (value) => value != null && value !== "",
  );
  const requested = query.period ?? (hasDates ? "custom" : "30");
  const issues: FilterIssues = {};

  if (requested === "custom") {
    const readDate = (value: unknown, field: "from" | "to") => {
      if (typeof value !== "string" || !isCalendarDate(value)) {
        issues[field] =
          field === "from"
            ? "Enter a valid start date."
            : "Enter a valid end date.";
        return "";
      }
      if (value > today) issues[field] = "Choose today or an earlier date.";
      return value;
    };
    const from = readDate(query.from, "from");
    const to = readDate(query.to, "to");
    if (from && to && !issues.from && !issues.to) {
      if (to < from) issues.to = "Choose the start date or a later date.";
      else if (calendarDays(from, to) > maximumRangeDays) {
        issues.to = `Choose a range of ${maximumRangeDays} days or less.`;
      }
    }
    return { filters: { period: "custom", from, to }, issues };
  }

  const period = isPreset(requested) ? requested : "30";
  if (!isPreset(requested)) issues.period = "Choose an available date range.";
  else if (hasDates)
    issues.period = "Choose Custom range to use start and end dates.";

  return {
    filters: {
      period,
      from: addCalendarDays(today, 1 - Number(period)),
      to: today,
    },
    issues,
  };
}

const count = z.number().int().nonnegative();
const date = z.string().refine(isCalendarDate);
const amount = z
  .number()
  .finite()
  .nonnegative()
  .refine((value) => {
    const cents = Math.round(value * 100);
    return Number.isSafeInteger(cents) && cents / 100 === value;
  });
const activity = z.object({
  requests: count,
  completed: count,
  settledPayments: count,
  grossKes: amount,
});

const analyticsSchema = z.object({
  from: date,
  to: date,
  granularity: z.enum(["day", "week"]),
  totals: activity.extend({ currentActiveProviders: count }),
  series: z
    .array(activity.extend({ start: date, end: date }))
    .min(1)
    .max(53),
  statusMix: z.object({
    inProgress: count,
    completed: count,
    cancelled: count,
    needsAttention: count,
  }),
  categories: z
    .array(
      z.object({
        id: z.string().refine((value) => sanitizeUUID(value) === value),
        name: z.string().trim().min(1),
        requests: count.positive(),
      }),
    )
    .max(8),
  otherCategoryRequests: count,
  unknownCategoryRequests: count,
});

export type AdminAnalytics = z.infer<typeof analyticsSchema>;

type AnalyticsResult =
  | { data: AdminAnalytics; error: null }
  | { data: null; error: string };
const unavailable: AnalyticsResult = {
  data: null,
  error: "Couldn’t load platform analytics.",
};

function isCompleteSnapshot(
  data: AdminAnalytics,
  filters: AdminAnalyticsFilters,
) {
  if (data.from !== filters.from || data.to !== filters.to) return false;
  const days = calendarDays(data.from, data.to);
  const bucketDays = days <= 31 ? 1 : 7;
  if (
    data.granularity !== (bucketDays === 1 ? "day" : "week") ||
    data.series.length !== Math.ceil(days / bucketDays)
  ) {
    return false;
  }
  const validBuckets = data.series.every(({ start, end }, index) => {
    const offset = index * bucketDays;
    return (
      start === addCalendarDays(data.from, offset) &&
      end ===
        addCalendarDays(data.from, Math.min(days, offset + bucketDays) - 1)
    );
  });
  const validCounts = (
    ["requests", "completed", "settledPayments"] as const
  ).every(
    (metric) =>
      data.series.reduce((sum, point) => sum + point[metric], 0) ===
      data.totals[metric],
  );
  const validGross =
    data.series.reduce(
      (cents, point) => cents + Math.round(point.grossKes * 100),
      0,
    ) === Math.round(data.totals.grossKes * 100);
  const statusRequests = Object.values(data.statusMix).reduce(
    (total, requests) => total + requests,
    0,
  );
  const categoryRequests =
    data.categories.reduce((total, category) => total + category.requests, 0) +
    data.otherCategoryRequests +
    data.unknownCategoryRequests;

  return (
    validBuckets &&
    validCounts &&
    validGross &&
    statusRequests === data.totals.requests &&
    categoryRequests === data.totals.requests &&
    new Set(data.categories.map(({ id }) => id)).size === data.categories.length
  );
}

export async function getAdminAnalytics(
  filters: AdminAnalyticsFilters,
  now = new Date(),
): Promise<AnalyticsResult> {
  const { period, from, to } = filters;
  if (
    !isCalendarDate(from) ||
    !isCalendarDate(to) ||
    to > getVisitFields(now).date
  )
    return unavailable;
  const days = calendarDays(from, to);
  if (
    days < 1 ||
    days > maximumRangeDays ||
    (period !== "custom" && (!isPreset(period) || days !== Number(period)))
  ) {
    return unavailable;
  }

  try {
    const { userId, error: roleError } = await requireAdmin();
    if (roleError || !userId) return unavailable;

    const { data, error } = await createAdminClient().rpc(
      "get_admin_platform_analytics",
      {
        p_admin_id: userId,
        p_from: from,
        p_to: to,
      },
    );
    if (error) {
      console.error(
        "[Admin analytics] Metrics query failed",
        /^[A-Z0-9]{5,12}$/.test(error.code) ? error.code : "unavailable",
      );
      return unavailable;
    }

    const parsed = analyticsSchema.safeParse(data);
    if (!parsed.success || !isCompleteSnapshot(parsed.data, filters)) {
      console.error(
        "[Admin analytics] Metrics did not match the requested range",
      );
      return unavailable;
    }

    return { data: parsed.data, error: null };
  } catch {
    return unavailable;
  }
}
