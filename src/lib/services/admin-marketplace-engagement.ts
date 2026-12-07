import "server-only";

import { z } from "zod";
import {
  engagementWeekdays,
  marketplaceEngagementDevices,
  parseEngagementFilters,
  type EngagementMetric,
  type EngagementSurface,
  type MarketplaceEngagementDevice,
} from "@/lib/analytics/engagement";
import { getVisitFields } from "@/lib/booking-time";
import { requireAdmin } from "@/lib/identity/require-admin";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  marketplaceSignalsPeriods,
  type MarketplaceSignalsPeriod,
} from "./admin-marketplace-signals";

const hoursPerDay = 24;
const weekSize = engagementWeekdays.length * hoursPerDay;
const count = z.number().int().safe().nonnegative();
const snapshot = z
  .object({
    hourly: z
      .array(
        z
          .object({
            weekday: z.number().int().min(1).max(engagementWeekdays.length),
            hour: z
              .number()
              .int()
              .min(0)
              .max(hoursPerDay - 1),
            count: count.positive(),
          })
          .strict(),
      )
      .max(weekSize),
    devices: z
      .array(
        z
          .object({
            device: z.enum(marketplaceEngagementDevices),
            count: count.positive(),
          })
          .strict(),
      )
      .max(marketplaceEngagementDevices.length),
    unsegmented: count,
    active_days: count.max(90),
  })
  .strict();

export type MarketplaceEngagement = {
  from: string;
  to: string;
  daysWithActivity: number;
  unsegmented: number;
  total: number;
  week: number[][];
  devices: Record<MarketplaceEngagementDevice, number>;
  peakHour: { hour: number; count: number; ties: number } | null;
};

function engagementReport(
  rows: z.infer<typeof snapshot>,
  from: string,
  to: string,
  period: MarketplaceSignalsPeriod,
): MarketplaceEngagement | null {
  const week = engagementWeekdays.map(() => Array<number>(hoursPerDay).fill(0));
  const hours = Array<number>(hoursPerDay).fill(0);
  const devices = { phone: 0, tablet: 0, desktop: 0, unknown: 0 };

  let total = 0;
  for (const { weekday, hour, count } of rows.hourly) {
    const day = week[weekday - 1];
    if (day[hour] > 0) return null;
    day[hour] = count;
    hours[hour] += count;
    total += count;
  }
  let deviceTotal = 0;
  for (const { device, count } of rows.devices) {
    if (devices[device] > 0) return null;
    devices[device] = count;
    deviceTotal += count;
  }
  if (
    !Number.isSafeInteger(total + rows.unsegmented) ||
    total !== deviceTotal ||
    rows.active_days > period ||
    rows.active_days > total ||
    (total > 0 && rows.active_days === 0)
  )
    return null;

  const peakCount = Math.max(...hours);
  return {
    from,
    to,
    daysWithActivity: rows.active_days,
    unsegmented: rows.unsegmented,
    total,
    week,
    devices,
    peakHour:
      peakCount > 0
        ? {
            hour: hours.indexOf(peakCount),
            count: peakCount,
            ties: hours.filter((value) => value === peakCount).length,
          }
        : null,
  };
}

export async function getAdminMarketplaceEngagement(
  period: MarketplaceSignalsPeriod,
  metric: EngagementMetric,
  surface: EngagementSurface,
  now = new Date(),
): Promise<MarketplaceEngagement | null> {
  const filters = parseEngagementFilters(metric, surface);
  if (
    !marketplaceSignalsPeriods.some(({ value }) => value === period) ||
    filters.metric !== metric ||
    filters.surface !== surface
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
      .rpc("get_admin_marketplace_engagement", {
        p_admin_id: userId,
        p_start: from,
        p_end: to,
        p_metric: metric,
        p_surface: surface === "all" ? null : surface,
      })
      .abortSignal(AbortSignal.timeout(7_000));
    if (error) return null;
    const parsed = snapshot.safeParse(data);
    return parsed.success
      ? engagementReport(parsed.data, from, to, period)
      : null;
  } catch {
    return null;
  }
}
