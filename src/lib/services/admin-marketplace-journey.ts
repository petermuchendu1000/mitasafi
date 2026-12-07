import "server-only";

import { z } from "zod";
import {
  isJourneyBucket,
  journeyActiveMaxSeconds,
  journeyBuckets,
  journeyKinds,
  journeySurfaces,
} from "@/lib/analytics/journey";
import { getVisitFields } from "@/lib/booking-time";
import { requireAdmin } from "@/lib/identity/require-admin";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  marketplaceSignalsPeriods,
  type MarketplaceSignalsPeriod,
} from "./admin-marketplace-signals";

const count = z.number().int().safe().nonnegative();
const journeyRow = z
  .object({
    surface: z.enum(journeySurfaces),
    kind: z.enum(journeyKinds),
    bucket: z.string().max(32),
    samples: count.positive(),
    units: count.positive(),
  })
  .strict()
  .refine(({ kind, bucket, samples, units }) => {
    if (!isJourneyBucket(kind, bucket)) return false;
    if (kind === "active")
      return units >= samples && units / samples <= journeyActiveMaxSeconds;
    return units === samples;
  });

const daily = z
  .object({ day: z.string().date(), views: count, active_seconds: count })
  .strict()
  .refine((row) => row.views > 0 || row.active_seconds > 0);
const maxRows =
  journeySurfaces.length *
  Object.values(journeyBuckets).reduce(
    (sum, buckets) => sum + buckets.length,
    0,
  );

const snapshot = z
  .object({
    rows: z.array(journeyRow).max(maxRows),
    daily: z.array(daily).max(90),
  })
  .strict();

export type MarketplaceJourney = {
  from: string;
  to: string;
  views: number;
  activeSeconds: number;
  rows: z.infer<typeof journeyRow>[];
  daily: z.infer<typeof daily>[];
};

function buildReport(
  data: z.infer<typeof snapshot>,
  from: string,
  to: string,
  period: MarketplaceSignalsPeriod,
): MarketplaceJourney | null {
  const unique = new Set<string>();
  let views = 0;
  let activeSeconds = 0;
  let totalSamples = 0;
  for (const row of data.rows) {
    const key = `${row.surface}:${row.kind}:${row.bucket}`;
    if (unique.has(key)) return null;
    unique.add(key);
    totalSamples += row.samples;
    if (row.kind === "page") views += row.units;
    if (row.kind === "active") activeSeconds += row.units;
  }
  if (![views, activeSeconds, totalSamples].every(Number.isSafeInteger))
    return null;

  const days = new Map(data.daily.map((row) => [row.day, row]));
  if (
    days.size !== data.daily.length ||
    data.daily.some(({ day }) => day < from || day > to) ||
    data.daily.reduce((sum, row) => sum + row.views, 0) !== views ||
    data.daily.reduce((sum, row) => sum + row.active_seconds, 0) !==
      activeSeconds
  )
    return null;

  const date = new Date(`${from}T00:00:00Z`);
  const filledDays = Array.from({ length: period }, () => {
    const day = date.toISOString().slice(0, 10);
    date.setUTCDate(date.getUTCDate() + 1);
    return days.get(day) ?? { day, views: 0, active_seconds: 0 };
  });

  return { from, to, views, activeSeconds, rows: data.rows, daily: filledDays };
}

export async function getAdminMarketplaceJourney(
  period: MarketplaceSignalsPeriod,
  now = new Date(),
): Promise<MarketplaceJourney | null> {
  if (!marketplaceSignalsPeriods.some(({ value }) => value === period))
    return null;

  try {
    const { userId, error: authError } = await requireAdmin();
    if (authError || !userId) return null;

    const to = getVisitFields(now).date;
    const start = new Date(`${to}T00:00:00Z`);
    start.setUTCDate(start.getUTCDate() - period + 1);
    const from = start.toISOString().slice(0, 10);
    const { data, error } = await createAdminClient()
      .rpc("get_admin_marketplace_journey", {
        p_admin_id: userId,
        p_start: from,
        p_end: to,
      })
      .abortSignal(AbortSignal.timeout(7_000));
    if (error) return null;
    const parsed = snapshot.safeParse(data);
    return parsed.success ? buildReport(parsed.data, from, to, period) : null;
  } catch {
    return null;
  }
}
