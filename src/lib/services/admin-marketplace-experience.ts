import "server-only";

import { z } from "zod";
import {
  marketplaceEngagementDevices,
  type MarketplaceEngagementDevice,
} from "@/lib/analytics/engagement";
import {
  experienceMetrics,
  experienceRatings,
  isExperienceBucket,
  type ExperienceRating,
  type ExperienceVital,
} from "@/lib/analytics/experience";
import { journeySurfaces } from "@/lib/analytics/journey";
import { getVisitFields } from "@/lib/booking-time";
import { requireAdmin } from "@/lib/identity/require-admin";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  marketplaceSignalsPeriods,
  type MarketplaceSignalsPeriod,
} from "./admin-marketplace-signals";

export type ExperienceDevice = MarketplaceEngagementDevice | "all";

const count = z.number().int().nonnegative().safe();
const experienceRow = z
  .object({
    surface: z.enum(journeySurfaces),
    metric: z.enum(experienceMetrics),
    bucket: z.enum([...experienceRatings, "observed"]),
    count: count.positive(),
  })
  .strict()
  .refine(({ metric, bucket }) => isExperienceBucket(metric, bucket));

export const experienceStreams = [
  "baseline",
  "journey",
  "demand",
  "experience",
] as const;
const noCoverage = { baseline: 0, journey: 0, demand: 0, experience: 0 };
const coverageRow = z
  .object({
    day: z.string().date(),
    baseline: count,
    journey: count,
    demand: count,
    experience: count,
  })
  .strict()
  .refine((entry) => experienceStreams.some((key) => entry[key] > 0));
const maxRows = journeySurfaces.length * (3 * experienceRatings.length + 2);
const snapshot = z
  .object({
    rows: z.array(experienceRow).max(maxRows),
    daily: z.array(coverageRow).max(90),
  })
  .strict();

export type MarketplaceExperience = z.infer<typeof snapshot> & {
  from: string;
  to: string;
  device: ExperienceDevice;
  coverage: Record<(typeof experienceStreams)[number], number>;
};

export function parseExperienceDevice(value: unknown): ExperienceDevice {
  return (
    marketplaceEngagementDevices.find((device) => device === value) ?? "all"
  );
}

export function summarizeVital(
  rows: MarketplaceExperience["rows"],
  metric: ExperienceVital,
) {
  const counts = { good: 0, needs_improvement: 0, poor: 0 };
  for (const row of rows) {
    if (row.metric === metric && row.bucket !== "observed")
      counts[row.bucket] += row.count;
  }
  const samples = counts.good + counts.needs_improvement + counts.poor;
  const rank = samples - Math.floor(samples / 4);
  const p75: ExperienceRating | null =
    samples === 0
      ? null
      : rank <= counts.good
        ? "good"
        : rank <= counts.good + counts.needs_improvement
          ? "needs_improvement"
          : "poor";
  return { counts, samples, p75 };
}

function buildReport(
  data: z.infer<typeof snapshot>,
  from: string,
  to: string,
  period: MarketplaceSignalsPeriod,
  device: ExperienceDevice,
): MarketplaceExperience | null {
  const unique = new Set(
    data.rows.map(
      ({ surface, metric, bucket }) => `${surface}:${metric}:${bucket}`,
    ),
  );
  const days = new Map(data.daily.map((row) => [row.day, row]));
  if (
    unique.size !== data.rows.length ||
    days.size !== data.daily.length ||
    data.daily.some(({ day }) => day < from || day > to)
  )
    return null;

  const measured = data.rows.reduce((sum, row) => sum + row.count, 0);
  const coverage = { ...noCoverage };
  for (const row of data.daily) {
    for (const stream of experienceStreams) coverage[stream] += row[stream];
  }
  if (
    !Number.isSafeInteger(measured) ||
    !Object.values(coverage).every(Number.isSafeInteger) ||
    measured > coverage.experience ||
    (device === "all" && measured !== coverage.experience)
  )
    return null;

  const date = new Date(`${from}T00:00:00Z`);
  const daily = Array.from({ length: period }, () => {
    const day = date.toISOString().slice(0, 10);
    date.setUTCDate(date.getUTCDate() + 1);
    return days.get(day) ?? { day, ...noCoverage };
  });

  return { ...data, daily, from, to, device, coverage };
}

export async function getAdminMarketplaceExperience(
  period: MarketplaceSignalsPeriod,
  device: ExperienceDevice,
  now = new Date(),
): Promise<MarketplaceExperience | null> {
  if (
    !marketplaceSignalsPeriods.some(({ value }) => value === period) ||
    parseExperienceDevice(device) !== device
  )
    return null;

  try {
    const { userId, error: authError } = await requireAdmin();
    if (authError || !userId) return null;

    const to = getVisitFields(now).date;
    const start = new Date(`${to}T00:00:00Z`);
    start.setUTCDate(start.getUTCDate() - period + 1);
    const from = start.toISOString().slice(0, 10);
    const { data, error } = await createAdminClient()
      .rpc("get_admin_marketplace_experience", {
        p_admin_id: userId,
        p_start: from,
        p_end: to,
        p_device: device === "all" ? null : device,
      })
      .abortSignal(AbortSignal.timeout(7_000));
    if (error) return null;
    const parsed = snapshot.safeParse(data);
    return parsed.success
      ? buildReport(parsed.data, from, to, period, device)
      : null;
  } catch {
    return null;
  }
}
