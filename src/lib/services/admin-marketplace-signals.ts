import "server-only";

import { z } from "zod";
import {
  isMarketplaceSignalPair,
  marketplaceSignalEvents,
  marketplaceSignalSurfaces,
  type MarketplaceSignalEvent,
  type MarketplaceSignalSurface,
} from "@/lib/analytics/signals";
import { getVisitFields } from "@/lib/booking-time";
import { requireAdmin } from "@/lib/identity/require-admin";
import { createAdminClient } from "@/lib/supabase/admin";

export const marketplaceSignalsPeriods = [
  { value: 7, label: "7 days" },
  { value: 30, label: "30 days" },
  { value: 90, label: "90 days" },
] as const;

export type MarketplaceSignalsPeriod =
  (typeof marketplaceSignalsPeriods)[number]["value"];

export function parseMarketplaceSignalsPeriod(
  value: unknown,
): MarketplaceSignalsPeriod {
  return (
    marketplaceSignalsPeriods.find((period) => String(period.value) === value)
      ?.value ?? 30
  );
}

export const marketplaceSignalSurfaceLabels: Record<
  MarketplaceSignalSurface,
  string
> = {
  home: "Home",
  services: "Services home",
  service_browse: "Service listings",
  provider_detail: "Provider profiles",
  service_request: "Service request form",
  rentals: "Rental listings",
  rental_detail: "Rental details",
};

export const marketplaceSignalEventLabels: Record<
  MarketplaceSignalEvent,
  string
> = {
  page_view: "Page views",
  search_results: "Searches with results",
  search_empty: "Searches without results",
  provider_open: "Provider links opened",
  listing_open: "Rental links opened",
  compare_open: "Comparisons opened",
  request_open: "Service request forms opened",
  inquiry_open: "Rental inquiry forms opened",
  filter_use: "Filter actions",
};

export const marketplaceOperationLabels = {
  account_created: "Accounts created",
  provider_created: "Provider profiles created",
  booking_requested: "Booking requests submitted",
  booking_completed: "Bookings completed",
  quote_sent: "Quotes sent",
  booking_disputed: "Booking disputes opened",
  review_submitted: "Service reviews submitted",
  rental_inquiry: "Rental inquiries submitted",
  rental_application: "Rental applications submitted",
  listing_published: "Listings published",
  payout_requested: "Payouts requested",
  payout_paid: "Payouts paid",
} as const;

export type MarketplaceOperation = keyof typeof marketplaceOperationLabels;

const operationEvents = Object.keys(
  marketplaceOperationLabels,
) as MarketplaceOperation[];
const count = z.number().int().positive().safe();
const date = z.string().date();

const interactionRow = z
  .object({
    day: date,
    surface: z.enum(marketplaceSignalSurfaces),
    event: z.enum(marketplaceSignalEvents),
    count,
  })
  .strict()
  .refine(({ surface, event }) => isMarketplaceSignalPair(surface, event));

const operationRow = z
  .object({
    day: date,
    event: z.custom<MarketplaceOperation>(
      (value) =>
        typeof value === "string" &&
        Object.hasOwn(marketplaceOperationLabels, value),
    ),
    count,
  })
  .strict();

const snapshot = z
  .object({
    daily: z
      .array(interactionRow)
      .max(
        90 * marketplaceSignalSurfaces.length * marketplaceSignalEvents.length,
      ),
    operations: z.array(operationRow).max(90 * operationEvents.length),
  })
  .strict();

type InteractionCounts = Record<MarketplaceSignalEvent, number>;
type OperationCounts = Record<MarketplaceOperation, number>;

type InteractionTotals = {
  pageViews: number;
  searches: number;
  emptySearches: number;
  intentActions: number;
};

export type MarketplaceSignals = {
  from: string;
  to: string;
  interactionRows: z.infer<typeof interactionRow>[];
  days: (InteractionTotals & {
    date: string;
    operations: number;
    events: InteractionCounts;
    operationCounts: OperationCounts;
  })[];
  totals: InteractionTotals & { operations: number };
  events: InteractionCounts;
  surfaces: (InteractionTotals & {
    surface: MarketplaceSignalSurface;
    events: InteractionCounts;
  })[];
  operations: OperationCounts;
};

type SignalsResult =
  | { data: MarketplaceSignals; error: null }
  | { data: null; error: string };
const unavailable: SignalsResult = {
  data: null,
  error: "Couldn’t load marketplace activity.",
};

function countsFor<Key extends string>(
  keys: readonly Key[],
): Record<Key, number> {
  return Object.fromEntries(keys.map((key) => [key, 0])) as Record<Key, number>;
}

function totalInteractions(events: InteractionCounts): InteractionTotals {
  return {
    pageViews: events.page_view,
    searches: events.search_results + events.search_empty,
    emptySearches: events.search_empty,
    intentActions:
      events.provider_open +
      events.listing_open +
      events.compare_open +
      events.request_open +
      events.inquiry_open,
  };
}

function totalCounts(counts: Record<string, number>) {
  return Object.values(counts).reduce((sum, value) => sum + value, 0);
}

function formatSnapshot(
  data: z.infer<typeof snapshot>,
  period: MarketplaceSignalsPeriod,
  to: string,
): MarketplaceSignals | null {
  const today = new Date(`${to}T00:00:00.000Z`);
  const calendar = new Map(
    Array.from({ length: period }, (_, index) => {
      const date = new Date(today);
      date.setUTCDate(today.getUTCDate() - period + index + 1);
      return [
        date.toISOString().slice(0, 10),
        {
          events: countsFor(marketplaceSignalEvents),
          operationCounts: countsFor(operationEvents),
        },
      ] as const;
    }),
  );
  const bySurface = new Map(
    marketplaceSignalSurfaces.map((surface) => [
      surface,
      countsFor(marketplaceSignalEvents),
    ]),
  );
  const events = countsFor(marketplaceSignalEvents);
  const operations = countsFor(operationEvents);
  const seen = new Set<string>();

  for (const row of data.daily) {
    const day = calendar.get(row.day);
    const surface = bySurface.get(row.surface);
    const key = `${row.day}/${row.surface}/${row.event}`;
    if (!day || !surface || seen.has(key)) return null;
    seen.add(key);
    day.events[row.event] += row.count;
    surface[row.event] += row.count;
    events[row.event] += row.count;
  }
  for (const row of data.operations) {
    const day = calendar.get(row.day);
    const key = `${row.day}/${row.event}`;
    if (!day || seen.has(key)) return null;
    seen.add(key);
    day.operationCounts[row.event] = row.count;
    operations[row.event] += row.count;
  }

  if (
    !Number.isSafeInteger(totalCounts(events)) ||
    !Number.isSafeInteger(totalCounts(operations))
  )
    return null;

  const days = Array.from(calendar, ([date, { events, operationCounts }]) => ({
    date,
    ...totalInteractions(events),
    operations: totalCounts(operationCounts),
    events,
    operationCounts,
  }));
  const surfaces = Array.from(bySurface, ([surface, events]) => ({
    surface,
    ...totalInteractions(events),
    events,
  }));

  return {
    from: days[0].date,
    to,
    interactionRows: data.daily,
    days,
    totals: {
      ...totalInteractions(events),
      operations: totalCounts(operations),
    },
    events,
    surfaces,
    operations,
  };
}

export async function getAdminMarketplaceSignals(
  period: MarketplaceSignalsPeriod,
  now?: Date,
): Promise<SignalsResult> {
  if (!marketplaceSignalsPeriods.some(({ value }) => value === period))
    return unavailable;

  try {
    const { userId, error: authError } = await requireAdmin();
    if (authError || !userId) return unavailable;

    const before = getVisitFields(now ?? new Date()).date;
    const { data, error } = await createAdminClient()
      .rpc("get_admin_marketplace_signals", {
        p_admin_id: userId,
        p_days: period,
      })
      .abortSignal(AbortSignal.timeout(7_000));
    if (error) return unavailable;
    const parsed = snapshot.safeParse(data);
    if (!parsed.success) return unavailable;

    const after = getVisitFields(now ?? new Date()).date;
    const result =
      formatSnapshot(parsed.data, period, after) ??
      (after !== before ? formatSnapshot(parsed.data, period, before) : null);
    return result ? { data: result, error: null } : unavailable;
  } catch {
    return unavailable;
  }
}
