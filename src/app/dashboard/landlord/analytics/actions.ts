import "server-only";

import { cache } from "react";
import { z } from "zod";
import { rentalTouchMetrics } from "@/lib/analytics/rental-touch";
import { getVisitFields } from "@/lib/booking-time";
import { getCachedRoles, getCachedUser } from "@/lib/cache/queries";
import { hasRole } from "@/lib/identity/roles";
import { createAdminClient } from "@/lib/supabase/admin";

export const landlordAnalyticsPeriods = [7, 30, 90, 180] as const;
export type LandlordAnalyticsPeriod = (typeof landlordAnalyticsPeriods)[number];
export const listingPageSize = 20;
export const maxListingPage = 1_000_000;
const listingStates = [
  "active",
  "draft",
  "paused",
  "rented",
  "expired",
  "archived",
  "other",
] as const;
export const applicationStates = [
  "new",
  "reviewing",
  "shortlisted",
  "approved",
  "rejected",
  "withdrawn",
] as const;

export function parseLandlordAnalyticsFilters(days: unknown, page: unknown) {
  const period =
    landlordAnalyticsPeriods.find((item) => String(item) === days) ?? 30;
  const listingPage =
    typeof page === "string" && /^[1-9][0-9]{0,6}$/.test(page)
      ? Number(page)
      : 1;
  return { period, page: listingPage <= maxListingPage ? listingPage : 1 };
}

const count = z.number().int().safe().nonnegative();
const latency = count.nullable();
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
    listing_view: count,
    save_intent: count,
    share_intent: count,
    inquiry_form_open: count,
    application_form_open: count,
  })
  .strict();
const periodFields = {
  inquiries: count,
  applications: count,
  rent_payments: count,
  rent_received_kes: money,
};
const totals = z
  .object({
    ...periodFields,
    new: count,
    reviewing: count,
    shortlisted: count,
    approved: count,
    rejected: count,
    withdrawn: count,
    decision_samples: count,
    decision_p50_seconds: latency,
    decision_p90_seconds: latency,
  })
  .strict()
  .refine(
    (row) =>
      applicationStates.reduce((sum, key) => sum + row[key], 0) ===
        row.applications &&
      row.decision_samples <= row.approved + row.rejected &&
      (row.decision_samples === 0
        ? row.decision_p50_seconds === null && row.decision_p90_seconds === null
        : row.decision_p50_seconds !== null &&
          row.decision_p90_seconds !== null &&
          row.decision_p50_seconds <= row.decision_p90_seconds),
  );

const portfolio = z
  .object({
    buildings: count,
    listings: count,
    active_listings: count,
    units: count,
    occupied: count,
    vacant: count,
    other: count,
    active_leases: count,
    expiring_30_days: count,
  })
  .strict()
  .refine(
    (row) =>
      row.active_listings <= row.listings &&
      row.occupied + row.vacant + row.other === row.units &&
      row.expiring_30_days <= row.active_leases,
  );

const daily = z
  .object({ day: z.string().date(), ...periodFields, reach })
  .strict();
const listing = z
  .object({
    id: z.string().uuid(),
    title: z.string().min(1).max(600),
    status: z.enum(listingStates),
    inquiries: count,
    applications: count,
    approved: count,
    reach,
  })
  .strict()
  .refine((row) => row.approved <= row.applications);

const snapshot = z
  .object({
    totals,
    reach,
    portfolio,
    daily: z.array(daily).max(180),
    listings: z.array(listing).max(listingPageSize),
    listing_total: count,
    page: count.min(1).max(maxListingPage),
  })
  .strict();

export type LandlordAnalytics = z.infer<typeof snapshot> & {
  from: string;
  to: string;
  period: LandlordAnalyticsPeriod;
};

const countKeys = ["inquiries", "applications", "rent_payments"] as const;
const listingKeys = ["inquiries", "applications", "approved"] as const;
const emptyReach = {
  listing_view: 0,
  save_intent: 0,
  share_intent: 0,
  inquiry_form_open: 0,
  application_form_open: 0,
};

function buildReport(
  data: z.infer<typeof snapshot>,
  from: string,
  to: string,
  period: LandlordAnalyticsPeriod,
  page: number,
): LandlordAnalytics | null {
  const byDay = new Map(data.daily.map((row) => [row.day, row]));
  const remaining = Math.max(
    0,
    data.listing_total - (page - 1) * listingPageSize,
  );
  if (
    data.page !== page ||
    data.listing_total !== data.portfolio.listings ||
    data.listings.length !== Math.min(remaining, listingPageSize) ||
    byDay.size !== data.daily.length ||
    data.daily.some(({ day }) => day < from || day > to) ||
    new Set(data.listings.map(({ id }) => id)).size !== data.listings.length ||
    countKeys.some(
      (key) =>
        data.daily.reduce((sum, row) => sum + row[key], 0) !== data.totals[key],
    ) ||
    listingKeys.some(
      (key) =>
        data.listings.reduce((sum, row) => sum + row[key], 0) >
        data.totals[key],
    ) ||
    data.daily.reduce((sum, row) => sum + asCents(row.rent_received_kes), 0) !==
      asCents(data.totals.rent_received_kes) ||
    rentalTouchMetrics.some(
      (key) =>
        data.daily.reduce((sum, row) => sum + row.reach[key], 0) !==
          data.reach[key] ||
        data.listings.reduce((sum, row) => sum + row.reach[key], 0) >
          data.reach[key],
    )
  )
    return null;

  const dayStart = new Date(`${from}T00:00:00Z`);
  const daily = Array.from({ length: period }, () => {
    const day = dayStart.toISOString().slice(0, 10);
    dayStart.setUTCDate(dayStart.getUTCDate() + 1);
    return (
      byDay.get(day) ?? {
        day,
        inquiries: 0,
        applications: 0,
        rent_payments: 0,
        rent_received_kes: 0,
        reach: emptyReach,
      }
    );
  });
  return { ...data, daily, from, to, period };
}

export const getLandlordAnalyticsActor = cache(async () => {
  const [{ user, error: authError }, { roles, error: roleError }] =
    await Promise.all([getCachedUser(), getCachedRoles()]);
  return !authError && !roleError && user && hasRole(roles, "landlord")
    ? user.id
    : null;
});

export const getLandlordAnalytics = cache(
  async (
    period: LandlordAnalyticsPeriod,
    page: number,
    now = new Date(),
  ): Promise<LandlordAnalytics | null> => {
    if (
      !landlordAnalyticsPeriods.includes(period) ||
      !Number.isSafeInteger(page) ||
      page < 1 ||
      page > maxListingPage
    )
      return null;

    try {
      const actor = await getLandlordAnalyticsActor();
      if (!actor) return null;

      const to = getVisitFields(now).date;
      const start = new Date(`${to}T00:00:00Z`);
      start.setUTCDate(start.getUTCDate() - period + 1);
      const from = start.toISOString().slice(0, 10);
      const { data, error } = await createAdminClient()
        .rpc("get_landlord_marketplace_analytics", {
          p_actor_id: actor,
          p_start: from,
          p_end: to,
          p_page: page,
        })
        .abortSignal(AbortSignal.timeout(7_000));
      if (error) return null;
      const parsed = snapshot.safeParse(data);
      return parsed.success
        ? buildReport(parsed.data, from, to, period, page)
        : null;
    } catch {
      return null;
    }
  },
);
