import "server-only";

import { z } from "zod";
import {
  growthBuckets,
  growthKinds,
  isGrowthBucket,
} from "@/lib/analytics/growth";
import { getVisitFields } from "@/lib/booking-time";
import { requireAdmin } from "@/lib/identity/require-admin";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  marketplaceSignalsPeriods,
  type MarketplaceSignalsPeriod,
} from "./admin-marketplace-signals";

const count = z.number().int().safe().nonnegative();
const growthRow = z
  .object({
    kind: z.enum(growthKinds),
    bucket: z.string().max(48),
    count: count.positive(),
  })
  .strict()
  .refine(({ kind, bucket }) => isGrowthBucket(kind, bucket));

const dailySchema = z
  .object({
    day: z.string().date(),
    entries: count,
    campaigns: count,
    onboarding: count,
  })
  .strict()
  .refine(
    ({ entries, campaigns, onboarding }) =>
      entries > 0 || campaigns > 0 || onboarding > 0,
  );
const maxRows = Object.values(growthBuckets).reduce(
  (sum, buckets) => sum + buckets.length,
  0,
);
const snapshot = z
  .object({
    rows: z.array(growthRow).max(maxRows),
    daily: z.array(dailySchema).max(90),
  })
  .strict();

export type MarketplaceGrowth = z.infer<typeof snapshot> & {
  from: string;
  to: string;
  totals: { entries: number; campaigns: number; onboarding: number };
};

const dailyKey = {
  entry: "entries",
  campaign: "campaigns",
  onboarding: "onboarding",
} as const;

function buildReport(
  data: z.infer<typeof snapshot>,
  from: string,
  to: string,
  period: MarketplaceSignalsPeriod,
): MarketplaceGrowth | null {
  const unique = new Set(
    data.rows.map(({ kind, bucket }) => `${kind}:${bucket}`),
  );
  const days = new Map(data.daily.map((row) => [row.day, row]));
  if (
    unique.size !== data.rows.length ||
    days.size !== data.daily.length ||
    data.daily.some(({ day }) => day < from || day > to)
  )
    return null;

  const totals = { entries: 0, campaigns: 0, onboarding: 0 };
  for (const row of data.rows) totals[dailyKey[row.kind]] += row.count;
  for (const key of Object.values(dailyKey)) {
    if (
      !Number.isSafeInteger(totals[key]) ||
      data.daily.reduce((sum, row) => sum + row[key], 0) !== totals[key]
    )
      return null;
  }

  const date = new Date(`${from}T00:00:00Z`);
  const daily = Array.from({ length: period }, () => {
    const day = date.toISOString().slice(0, 10);
    date.setUTCDate(date.getUTCDate() + 1);
    return days.get(day) ?? { day, entries: 0, campaigns: 0, onboarding: 0 };
  });

  return { ...data, daily, from, to, totals };
}

export async function getAdminMarketplaceGrowth(
  period: MarketplaceSignalsPeriod,
  now = new Date(),
): Promise<MarketplaceGrowth | null> {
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
      .rpc("get_admin_marketplace_growth", {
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
