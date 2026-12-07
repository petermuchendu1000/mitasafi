import "server-only";

import { z } from "zod";
import { getVisitFields } from "@/lib/booking-time";
import { requireAdmin } from "@/lib/identity/require-admin";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  marketplaceSignalsPeriods,
  type MarketplaceSignalsPeriod,
} from "./admin-marketplace-signals";

const count = z.number().int().safe().nonnegative();
const latency = count.nullable();
const serviceMilestoneFields = {
  opened: count,
  responded: count,
  quoted: count,
  quote_accepted: count,
  started: count,
  completed: count,
  settled: count,
};
const serviceStateFields = {
  current_open: count,
  current_completed: count,
  current_cancelled: count,
  current_attention: count,
};
const rentalStateFields = {
  new: count,
  reviewing: count,
  shortlisted: count,
  approved: count,
  rejected: count,
  withdrawn: count,
};
export const serviceMilestoneKeys = Object.keys(
  serviceMilestoneFields,
) as (keyof typeof serviceMilestoneFields)[];
export const serviceStateKeys = Object.keys(
  serviceStateFields,
) as (keyof typeof serviceStateFields)[];
export const rentalStateKeys = Object.keys(
  rentalStateFields,
) as (keyof typeof rentalStateFields)[];

function orderedPercentiles(
  samples: number,
  p50: number | null,
  p90: number | null,
) {
  return samples === 0
    ? p50 === null && p90 === null
    : p50 !== null && p90 !== null && p90 >= p50;
}

const servicesSchema = z
  .object({
    requested: count,
    ...serviceMilestoneFields,
    ...serviceStateFields,
    response_samples: count,
    response_p50_seconds: latency,
    response_p90_seconds: latency,
  })
  .strict()
  .refine(
    (row) =>
      serviceMilestoneKeys.every((key) => row[key] <= row.requested) &&
      serviceStateKeys.reduce((sum, key) => sum + row[key], 0) ===
        row.requested &&
      row.response_samples <= row.responded &&
      orderedPercentiles(
        row.response_samples,
        row.response_p50_seconds,
        row.response_p90_seconds,
      ),
  );

const rentalsSchema = z
  .object({
    applied: count,
    ...rentalStateFields,
    decision_samples: count,
    decision_p50_seconds: latency,
    decision_p90_seconds: latency,
  })
  .strict()
  .refine(
    (row) =>
      rentalStateKeys.reduce((sum, key) => sum + row[key], 0) === row.applied &&
      row.decision_samples <= row.approved + row.rejected &&
      orderedPercentiles(
        row.decision_samples,
        row.decision_p50_seconds,
        row.decision_p90_seconds,
      ),
  );

const dailySchema = z
  .object({
    day: z.string().date(),
    requested: count,
    completed: count,
    applied: count,
    approved: count,
  })
  .strict()
  .refine(
    ({ requested, completed, applied, approved }) =>
      (requested > 0 || applied > 0) &&
      completed <= requested &&
      approved <= applied,
  );

const progressionSchema = z
  .object({
    services: servicesSchema,
    rentals: rentalsSchema,
    daily: z.array(dailySchema).max(90),
  })
  .strict();

export type MarketplaceProgression = z.infer<typeof progressionSchema> & {
  from: string;
  to: string;
};

function buildReport(
  data: z.infer<typeof progressionSchema>,
  from: string,
  to: string,
  period: MarketplaceSignalsPeriod,
): MarketplaceProgression | null {
  const days = new Map(data.daily.map((row) => [row.day, row]));
  if (
    days.size !== data.daily.length ||
    data.daily.some(({ day }) => day < from || day > to)
  )
    return null;

  const totals = {
    requested: data.services.requested,
    completed: data.services.completed,
    applied: data.rentals.applied,
    approved: data.rentals.approved,
  };
  for (const key of [
    "requested",
    "completed",
    "applied",
    "approved",
  ] as const) {
    if (data.daily.reduce((sum, row) => sum + row[key], 0) !== totals[key])
      return null;
  }

  const date = new Date(`${from}T00:00:00Z`);
  const daily = Array.from({ length: period }, () => {
    const day = date.toISOString().slice(0, 10);
    date.setUTCDate(date.getUTCDate() + 1);
    return (
      days.get(day) ?? {
        day,
        requested: 0,
        completed: 0,
        applied: 0,
        approved: 0,
      }
    );
  });

  return { ...data, from, to, daily };
}

export async function getAdminMarketplaceProgression(
  period: MarketplaceSignalsPeriod,
  now = new Date(),
): Promise<MarketplaceProgression | null> {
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
      .rpc("get_admin_marketplace_progression", {
        p_admin_id: userId,
        p_start: from,
        p_end: to,
      })
      .abortSignal(AbortSignal.timeout(7_000));
    if (error) return null;
    const parsed = progressionSchema.safeParse(data);
    return parsed.success ? buildReport(parsed.data, from, to, period) : null;
  } catch {
    return null;
  }
}
