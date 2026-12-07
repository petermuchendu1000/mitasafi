import "server-only";

import { z } from "zod";
import {
  demandAxes,
  demandMarkets,
  demandOutcomes,
  isDemandBucket,
  type DemandAxis,
  type DemandMarket,
} from "@/lib/analytics/demand";
import { getVisitFields } from "@/lib/booking-time";
import { requireAdmin } from "@/lib/identity/require-admin";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  marketplaceSignalsPeriods,
  type MarketplaceSignalsPeriod,
} from "./admin-marketplace-signals";

const count = z.number().int().safe().nonnegative();
const outcomes = { matches: count, no_matches: count, unavailable: count };
const positive = ({ matches, no_matches, unavailable }: DemandCounts) =>
  matches > 0 || no_matches > 0 || unavailable > 0;
const snapshot = z
  .object({
    totals: z.object(outcomes).strict(),
    rows: z
      .array(
        z
          .object({ bucket: z.string().min(1).max(54), ...outcomes })
          .strict()
          .refine(positive),
      )
      .max(2500),
    daily: z
      .array(
        z
          .object({ day: z.string().date(), ...outcomes })
          .strict()
          .refine(positive),
      )
      .max(90),
  })
  .strict();

export type DemandCounts = {
  matches: number;
  no_matches: number;
  unavailable: number;
};
export type MarketplaceDemand = z.infer<typeof snapshot> & {
  from: string;
  to: string;
  axis: DemandAxis;
  market: DemandMarket;
};

export function parseDemandFilters(
  market: unknown,
  axis: unknown,
): { market: DemandMarket; axis: DemandAxis } {
  return {
    market: demandMarkets.find((item) => item === market) ?? "services",
    axis: demandAxes.find((item) => item === axis) ?? "area",
  };
}

function buildReport(
  data: z.infer<typeof snapshot>,
  from: string,
  to: string,
  period: MarketplaceSignalsPeriod,
  market: DemandMarket,
  axis: DemandAxis,
): MarketplaceDemand | null {
  const buckets = new Set(data.rows.map(({ bucket }) => bucket));
  const days = new Map(data.daily.map((row) => [row.day, row]));
  if (
    buckets.size !== data.rows.length ||
    days.size !== data.daily.length ||
    data.rows.some(({ bucket }) => !isDemandBucket(market, axis, bucket)) ||
    data.daily.some(({ day }) => day < from || day > to)
  )
    return null;

  let total = 0;
  for (const key of demandOutcomes) {
    const available = data.totals[key];
    if (
      data.rows.reduce((sum, row) => sum + row[key], 0) !== available ||
      data.daily.reduce((sum, row) => sum + row[key], 0) !== available
    )
      return null;
    total += available;
  }
  if (!Number.isSafeInteger(total)) return null;

  const date = new Date(`${from}T00:00:00Z`);
  const daily = Array.from({ length: period }, () => {
    const day = date.toISOString().slice(0, 10);
    date.setUTCDate(date.getUTCDate() + 1);
    return days.get(day) ?? { day, matches: 0, no_matches: 0, unavailable: 0 };
  });

  return { ...data, daily, from, to, axis, market };
}

export async function getAdminMarketplaceDemand(
  period: MarketplaceSignalsPeriod,
  market: DemandMarket,
  axis: DemandAxis,
  now = new Date(),
): Promise<MarketplaceDemand | null> {
  if (
    !marketplaceSignalsPeriods.some(({ value }) => value === period) ||
    !demandMarkets.includes(market) ||
    !demandAxes.includes(axis)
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
      .rpc("get_admin_marketplace_demand", {
        p_admin_id: userId,
        p_start: from,
        p_end: to,
        p_market: market,
        p_axis: axis,
      })
      .abortSignal(AbortSignal.timeout(7_000));
    if (error) return null;
    const parsed = snapshot.safeParse(data);
    return parsed.success
      ? buildReport(parsed.data, from, to, period, market, axis)
      : null;
  } catch {
    return null;
  }
}
