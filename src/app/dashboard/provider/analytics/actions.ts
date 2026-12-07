import "server-only";

import { cache } from "react";
import { z } from "zod";
import { providerTouchMetrics } from "@/lib/analytics/provider-touch";
import { getVisitFields } from "@/lib/booking-time";
import { getCachedRoles, getCachedUser } from "@/lib/cache/queries";
import { hasRole } from "@/lib/identity/roles";
import { createAdminClient } from "@/lib/supabase/admin";

export const periods = [7, 30, 90, 180] as const;
export type AnalyticsPeriod = (typeof periods)[number];
export const reviewDimensions = [
  "quality",
  "communication",
  "timeliness",
  "professionalism",
  "value",
] as const;
const socialPlatforms = [
  "website",
  "facebook",
  "instagram",
  "tiktok",
  "twitter",
  "linkedin",
  "youtube",
] as const;

export function parseAnalyticsPeriod(
  days: unknown,
  months?: unknown,
): AnalyticsPeriod {
  return (
    periods.find((period) => String(period) === days) ??
    (months === "3" ? 90 : months === "6" ? 180 : 30)
  );
}

const count = z.number().int().safe().nonnegative();
const latency = count.nullable();
const stars = z.number().int().min(1).max(5);
const score = z.number().min(1).max(5);
const asCents = (value: number) => Math.round(value * 100);
const money = z
  .number()
  .nonnegative()
  .refine(
    (value) =>
      Number.isSafeInteger(asCents(value)) && asCents(value) / 100 === value,
  );
const reach = z
  .object({
    profile_view: count,
    service_view: count,
    request_form_open: count,
    call_intent: count,
    whatsapp_intent: count,
  })
  .strict();
const dailyFields = {
  requests: count,
  completed_jobs: count,
  settled_payments: count,
  gross_kes: money,
  platform_fees_kes: money,
  provider_credit_kes: money,
  completed_payouts: count,
  paid_out_kes: money,
  social_clicks: count,
};

function moneyReconciles(row: {
  gross_kes: number;
  platform_fees_kes: number;
  provider_credit_kes: number;
}) {
  return (
    asCents(row.gross_kes) ===
    asCents(row.platform_fees_kes) + asCents(row.provider_credit_kes)
  );
}

const totals = z
  .object({
    ...dailyFields,
    responded: count,
    response_samples: count,
    response_p50_seconds: latency,
    response_p90_seconds: latency,
    cohort_completed: count,
    cohort_current_completed: count,
    cohort_open: count,
    cohort_attention: count,
    cohort_cancelled: count,
  })
  .strict()
  .refine(
    (row) =>
      row.cohort_current_completed +
        row.cohort_open +
        row.cohort_attention +
        row.cohort_cancelled ===
        row.requests &&
      row.cohort_completed <= row.requests &&
      row.response_samples <= row.responded &&
      row.responded <= row.requests &&
      (row.response_samples === 0
        ? row.response_p50_seconds === null && row.response_p90_seconds === null
        : row.response_p50_seconds !== null &&
          row.response_p90_seconds !== null &&
          row.response_p50_seconds <= row.response_p90_seconds) &&
      moneyReconciles(row),
  );

const daily = z
  .object({ day: z.string().date(), ...dailyFields, reach })
  .strict()
  .refine(moneyReconciles);
const service = z
  .object({
    service_id: z.string().uuid(),
    name: z.string().min(1).max(600),
    requests: count,
    responded: count,
    cohort_completed: count,
    completed_jobs: count,
  })
  .strict()
  .refine(
    (row) =>
      row.responded <= row.requests &&
      row.cohort_completed <= row.requests &&
      (row.requests > 0 || row.completed_jobs > 0),
  );

const review = z
  .object({
    count,
    average: score.nullable(),
    distribution: z
      .array(z.object({ rating: stars, count }).strict())
      .length(5),
    dimensions: z
      .array(
        z
          .object({
            dimension: z.enum(reviewDimensions),
            count: count.positive(),
            average: score,
          })
          .strict(),
      )
      .max(reviewDimensions.length),
  })
  .strict()
  .refine(
    (row) =>
      new Set(row.distribution.map(({ rating }) => rating)).size === 5 &&
      new Set(row.dimensions.map(({ dimension }) => dimension)).size ===
        row.dimensions.length &&
      row.distribution.reduce((sum, entry) => sum + entry.count, 0) ===
        row.count &&
      row.dimensions.every((dimension) => dimension.count <= row.count) &&
      (row.count === 0 ? row.average === null : row.average !== null),
  );

const snapshotSchema = z
  .object({
    totals,
    reach,
    daily: z.array(daily).max(180),
    services: z.array(service).max(8),
    reviews: review,
    social: z
      .array(
        z
          .object({
            platform: z.enum(socialPlatforms),
            count: count.positive(),
          })
          .strict(),
      )
      .max(socialPlatforms.length),
  })
  .strict();

export type ProviderAnalytics = z.infer<typeof snapshotSchema> & {
  from: string;
  to: string;
  period: AnalyticsPeriod;
};

const dailyCountKeys = [
  "requests",
  "completed_jobs",
  "settled_payments",
  "completed_payouts",
  "social_clicks",
] as const;
const dailyMoneyKeys = [
  "gross_kes",
  "platform_fees_kes",
  "provider_credit_kes",
  "paid_out_kes",
] as const;
const serviceCountKeys = [
  "requests",
  "responded",
  "cohort_completed",
  "completed_jobs",
] as const;
const emptyDay = {
  requests: 0,
  completed_jobs: 0,
  settled_payments: 0,
  gross_kes: 0,
  platform_fees_kes: 0,
  provider_credit_kes: 0,
  completed_payouts: 0,
  paid_out_kes: 0,
  social_clicks: 0,
  reach: {
    profile_view: 0,
    service_view: 0,
    request_form_open: 0,
    call_intent: 0,
    whatsapp_intent: 0,
  },
};

function buildReport(
  data: z.infer<typeof snapshotSchema>,
  from: string,
  to: string,
  period: AnalyticsPeriod,
): ProviderAnalytics | null {
  const days = new Map(data.daily.map((row) => [row.day, row]));
  if (
    days.size !== data.daily.length ||
    data.daily.some(({ day }) => day < from || day > to) ||
    new Set(data.services.map(({ service_id }) => service_id)).size !==
      data.services.length ||
    new Set(data.social.map(({ platform }) => platform)).size !==
      data.social.length ||
    data.social.reduce((sum, row) => sum + row.count, 0) !==
      data.totals.social_clicks ||
    dailyCountKeys.some(
      (key) =>
        data.daily.reduce((sum, row) => sum + row[key], 0) !== data.totals[key],
    ) ||
    dailyMoneyKeys.some(
      (key) =>
        data.daily.reduce((sum, row) => sum + asCents(row[key]), 0) !==
        asCents(data.totals[key]),
    ) ||
    providerTouchMetrics.some(
      (key) =>
        data.daily.reduce((sum, row) => sum + row.reach[key], 0) !==
        data.reach[key],
    ) ||
    serviceCountKeys.some(
      (key) =>
        data.services.reduce((sum, row) => sum + row[key], 0) >
        data.totals[key],
    )
  )
    return null;

  const date = new Date(`${from}T00:00:00Z`);
  const daily = Array.from({ length: period }, () => {
    const day = date.toISOString().slice(0, 10);
    date.setUTCDate(date.getUTCDate() + 1);
    return days.get(day) ?? { day, ...emptyDay };
  });
  return { ...data, daily, from, to, period };
}

export const getProviderAnalyticsActor = cache(async () => {
  const [{ user, error: authError }, { roles, error: roleError }] =
    await Promise.all([getCachedUser(), getCachedRoles()]);
  return !authError && !roleError && user && hasRole(roles, "service_provider")
    ? user.id
    : null;
});

export const getProviderAnalytics = cache(
  async (
    period: AnalyticsPeriod,
    now = new Date(),
  ): Promise<ProviderAnalytics | null> => {
    if (!periods.includes(period)) return null;
    try {
      const actor = await getProviderAnalyticsActor();
      if (!actor) return null;

      const to = getVisitFields(now).date;
      const first = new Date(`${to}T00:00:00Z`);
      first.setUTCDate(first.getUTCDate() - period + 1);
      const from = first.toISOString().slice(0, 10);
      const { data, error } = await createAdminClient()
        .rpc("get_provider_marketplace_analytics", {
          p_actor_id: actor,
          p_start: from,
          p_end: to,
        })
        .abortSignal(AbortSignal.timeout(7_000));
      if (error) return null;
      const parsed = snapshotSchema.safeParse(data);
      return parsed.success ? buildReport(parsed.data, from, to, period) : null;
    } catch {
      return null;
    }
  },
);
