/** @jest-environment node */
import { NextRequest } from "next/server";
import { GET } from "./route";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  searchAlertEmailConfigured,
  searchAlertSmsConfigured,
  sendSearchAlertDigest,
} from "@/lib/search-alerts/delivery-provider";

jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));
jest.mock("@/lib/search-alerts/action-links", () => ({
  searchAlertActionUrl: (id: string, action: string) =>
    `https://marketplace.example.test/search-alerts/manage?key=${id}-${action}`,
}));
jest.mock("@/lib/search-alerts/delivery-provider", () => ({
  searchAlertEmailConfigured: jest.fn(),
  searchAlertSmsConfigured: jest.fn(),
  sendSearchAlertDigest: jest.fn(),
}));

const alertId = "10000000-0000-4000-8000-000000000001";
const listingId = "20000000-0000-4000-8000-000000000001";
const jobs = ["email", "sms"] as const;
const deliveries = jobs.map((channel, i) => ({
  id: `30000000-0000-4000-8000-00000000000${i + 1}`,
  lease_token: `40000000-0000-4000-8000-00000000000${i + 1}`,
  alert_id: alertId,
  channel,
  contact: channel === "email" ? "reader@example.invalid" : "+254700000001",
  payload: {
    listings: [listingId],
    text: "One match",
    unsubscribe_url:
      "https://marketplace.example.test/search-alerts/manage?key=test",
  },
  window_expires_at: "2026-12-12T10:00:00.000Z",
}));
const originEnv = process.env;
const alert: {
  id: string;
  intent: "rent" | "sale";
  areas: string[];
  property_types: string[];
  bedrooms_min: number | null;
  bedrooms_max: number | null;
  price_min: number;
  price_max: number;
  verified_only: boolean;
  available_now: boolean;
  has_tour: boolean;
  search_query: string | null;
  browse_filters: {
    area?: string;
    location?: string;
    currency?: "KES";
    residential?: boolean;
  } | null;
  notify_email: boolean;
  notify_sms: boolean;
  email_confirmed_at: string | null;
  sms_confirmed_at: string | null;
  last_notified_at: string;
  last_sms_notified_at: string;
} = {
  id: alertId,
  intent: "rent",
  areas: ["Ruiru"],
  property_types: ["apartment"],
  bedrooms_min: 0,
  bedrooms_max: 2,
  price_min: 0,
  price_max: 9000,
  verified_only: true,
  available_now: true,
  has_tour: false,
  search_query: null,
  browse_filters: null,
  notify_email: true,
  notify_sms: true,
  email_confirmed_at: "2026-12-01T10:00:00.000Z",
  sms_confirmed_at: "2026-12-01T09:00:00.000Z",
  last_notified_at: "2026-12-11T08:00:00.000Z",
  last_sms_notified_at: "2026-12-11T07:00:00.000Z",
};
const listing = {
  id: listingId,
  title: "One-bedroom near the station",
  area: "Ruiru",
  bedrooms: 1,
  currency: "KES",
  intent: "rent" as const,
  rent_amount: 8500,
  sale_price: null as number | null,
  published_at: "2026-12-11T08:30:00.000Z",
};

function query(data: unknown) {
  const chain = {
    select: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    or: jest.fn().mockReturnThis(),
    order: jest.fn().mockReturnThis(),
    in: jest.fn().mockReturnThis(),
    limit: jest.fn().mockReturnThis(),
    gt: jest.fn().mockReturnThis(),
    gte: jest.fn().mockReturnThis(),
    lt: jest.fn().mockReturnThis(),
    lte: jest.fn().mockReturnThis(),
    abortSignal: jest.fn().mockResolvedValue({ data, error: null }),
  };
  return chain;
}

function formRequest(search: string, bearer = "fixture-cron") {
  return new NextRequest(
    `https://marketplace.example.test/api/cron/search-alerts?${search}`,
    {
      headers: { Authorization: `Bearer ${bearer}` },
    },
  );
}

type ListingFixture = Omit<typeof listing, "intent"> & {
  intent: "rent" | "sale";
};

function database({
  alerts = [alert],
  listings = [listing],
  batch = deliveries,
  rejectBeginId = "",
}: {
  alerts?: (typeof alert)[];
  listings?: ListingFixture[];
  batch?: typeof deliveries;
  rejectBeginId?: string;
} = {}) {
  const alertsQuery = query(alerts);
  const listingsQuery = query(listings);
  const from = jest.fn((table: string) =>
    table === "search_alerts" ? alertsQuery : listingsQuery,
  );
  const rpc = jest.fn((name: string, args: Record<string, unknown>) => {
    if (name === "reserve_search_alert_digest")
      return query({ status: "queued" });
    if (name === "claim_search_alert_digest")
      return query({ jobs: batch, review: 0 });
    if (name === "begin_search_alert_digest")
      return query({ status: args.p_id === rejectBeginId ? "stale" : "ready" });
    if (name === "finish_search_alert_digest") {
      const status =
        args.p_outcome === "accepted"
          ? "sent"
          : args.p_outcome === "retry"
            ? "queued"
            : "review";
      return query({ status });
    }
    throw new Error(`Unexpected RPC ${name}`);
  });
  jest
    .mocked(createAdminClient)
    .mockReturnValue({ from, rpc } as unknown as ReturnType<
      typeof createAdminClient
    >);
  return { from, rpc, alertsQuery, listingsQuery };
}

beforeEach(() => {
  jest.resetAllMocks();
  jest.useFakeTimers({ now: new Date("2026-12-11T10:00:00.000Z") });
  process.env = { ...originEnv, CRON_SECRET: "fixture-cron" };
  jest.mocked(searchAlertEmailConfigured).mockReturnValue(true);
  jest.mocked(searchAlertSmsConfigured).mockReturnValue(true);
  jest.mocked(sendSearchAlertDigest).mockResolvedValue("accepted");
});

afterEach(() => {
  process.env = originEnv;
  jest.useRealTimers();
});

test("rejects unauthorized calls and malformed pagination without database reads", async () => {
  expect((await GET(formRequest("frequency=daily", "wrong"))).status).toBe(401);
  expect((await GET(formRequest("frequency=monthly"))).status).toBe(400);
  expect(
    (await GET(formRequest("frequency=daily&cursor=invalid"))).status,
  ).toBe(400);
  expect(createAdminClient).not.toHaveBeenCalled();
});

test("selects each confirmed channel with its independent watermark and acknowledges only accepted work", async () => {
  const { rpc, listingsQuery } = database();
  jest
    .mocked(sendSearchAlertDigest)
    .mockResolvedValueOnce("accepted")
    .mockResolvedValueOnce("retry");
  const response = await GET(formRequest("frequency=daily"));
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    success: true,
    alertsProcessed: 1,
    emailsSent: 1,
    smsSent: 0,
    queued: 1,
  });
  expect(listingsQuery.gte).toHaveBeenCalledWith(
    "published_at",
    "2026-12-11T08:00:00.001Z",
  );
  expect(listingsQuery.gte).toHaveBeenCalledWith(
    "published_at",
    "2026-12-11T07:00:00.001Z",
  );
  expect(listingsQuery.gte).toHaveBeenCalledWith("bedrooms", 0);
  expect(listingsQuery.gte).toHaveBeenCalledWith("rent_amount", 0);
  expect(listingsQuery.eq).toHaveBeenCalledWith("currency", "KES");
  expect(listingsQuery.eq).toHaveBeenCalledWith("intent", "rent");
  expect(listingsQuery.eq).toHaveBeenCalledWith("is_verified", true);
  expect(listingsQuery.eq).toHaveBeenCalledWith("available_now", true);
  expect(listingsQuery.eq).not.toHaveBeenCalledWith("has_tour", true);
  expect(listingsQuery.or).not.toHaveBeenCalled();
  expect(listingsQuery.in).toHaveBeenCalledWith("area", ["Ruiru"]);
  for (const [selected, expected] of [
    ["email", alert.last_notified_at],
    ["sms", alert.last_sms_notified_at],
  ]) {
    expect(rpc).toHaveBeenCalledWith(
      "reserve_search_alert_digest",
      expect.objectContaining({
        p_alert_id: alertId,
        p_channel: selected,
        p_expected_cursor: expected,
        p_next_cursor: listing.published_at,
        p_payload: expect.objectContaining({
          listings: [listingId],
          text: expect.stringContaining(`/listings/${listingId}`),
        }),
      }),
    );
  }
  expect(rpc).toHaveBeenCalledWith(
    "finish_search_alert_digest",
    expect.objectContaining({ p_id: deliveries[1].id, p_outcome: "retry" }),
  );
});

test("applies saved keywords and video tours before selecting matches and links to those filters in SMS", async () => {
  const keyword = 'Balcony, 50% shade ("south*")';
  const { rpc, listingsQuery } = database({
    alerts: [{ ...alert, search_query: keyword, has_tour: true }],
    listings: [
      listing,
      { ...listing, id: "20000000-0000-4000-8000-000000000002" },
    ],
  });
  expect((await GET(formRequest("frequency=daily"))).status).toBe(200);
  expect(listingsQuery.eq).toHaveBeenCalledWith("has_tour", true);
  const textPattern = String.raw`"***=Balcony, 50% shade (\"south*\")"`;
  expect(listingsQuery.or).toHaveBeenCalledWith(
    `title.imatch.${textPattern},description.imatch.${textPattern},area.imatch.${textPattern}`,
  );
  const filterParams = new URLSearchParams({ tour: "true", q: keyword });
  expect(rpc).toHaveBeenCalledWith(
    "reserve_search_alert_digest",
    expect.objectContaining({
      p_channel: "sms",
      p_payload: expect.objectContaining({
        text: expect.stringContaining(filterParams.toString()),
      }),
    }),
  );
});

test("sale alerts use sale_price, stay intent-isolated, and never inherit rental wording", async () => {
  const saleListing = {
    ...listing,
    title: "Family house with a garden",
    intent: "sale" as const,
    rent_amount: 0,
    sale_price: 12_000_000_000,
  };
  const { rpc, listingsQuery } = database({
    alerts: [{
      ...alert,
      intent: "sale",
      bedrooms_min: null,
      bedrooms_max: 4,
      price_min: 8_000_000_000,
      price_max: 12_000_000_000,
      browse_filters: { location: "nairobi", currency: "KES", residential: true },
    }],
    listings: [
      saleListing,
      {
        ...saleListing,
        id: "20000000-0000-4000-8000-000000000002",
        title: "Another family home",
        sale_price: 10_000_000_000,
      },
    ],
    batch: [],
  });
  expect((await GET(formRequest("frequency=daily")))).toHaveProperty("status", 200);
  expect(listingsQuery.eq).toHaveBeenCalledWith("intent", "sale");
  expect(listingsQuery.gte).toHaveBeenCalledWith("sale_price", 8_000_000_000);
  expect(listingsQuery.lte).toHaveBeenCalledWith("sale_price", 12_000_000_000);
  expect(listingsQuery.lte).toHaveBeenCalledWith("bedrooms", 4);
  expect(listingsQuery.gte).not.toHaveBeenCalledWith("bedrooms", 0);
  expect(listingsQuery.gte).not.toHaveBeenCalledWith("rent_amount", 8_000_000_000);
  expect(rpc).toHaveBeenCalledWith(
    "reserve_search_alert_digest",
    expect.objectContaining({
      p_channel: "email",
      p_payload: expect.objectContaining({
        text: expect.stringContaining("KES 12,000,000,000"),
      }),
    }),
  );
  const emailReserve = rpc.mock.calls.find(([name, args]) =>
    name === "reserve_search_alert_digest" &&
    (args as { p_channel?: string }).p_channel === "email"
  );
  const emailText = (emailReserve?.[1] as { p_payload?: { text?: string } })?.p_payload?.text ?? "";
  expect(emailText).toContain("new properties for sale");
  expect(emailText).not.toContain("per month");
  expect(rpc).toHaveBeenCalledWith(
    "reserve_search_alert_digest",
    expect.objectContaining({
      p_channel: "sms",
      p_payload: expect.objectContaining({ text: expect.stringContaining("intent=sale") }),
    }),
  );
  expect(rpc).toHaveBeenCalledWith(
    "reserve_search_alert_digest",
    expect.objectContaining({
      p_channel: "sms",
      p_payload: expect.objectContaining({
        text: expect.stringContaining("bedroomsMax=4"),
      }),
    }),
  );
});

test("uses the exact saved browse location, area, property category, and currency filters", async () => {
  const area = "Juja Farm (North)";
  const { rpc, listingsQuery } = database({
    alerts: [
      {
        ...alert,
        browse_filters: {
          area,
          location: "juja",
          currency: "KES",
          residential: true,
        },
      },
    ],
    listings: [
      listing,
      { ...listing, id: "20000000-0000-4000-8000-000000000002" },
    ],
  });
  expect((await GET(formRequest("frequency=daily"))).status).toBe(200);
  expect(listingsQuery.in).not.toHaveBeenCalledWith("area", expect.anything());
  expect(listingsQuery.eq).not.toHaveBeenCalledWith("currency", "KES");
  expect(listingsQuery.or).toHaveBeenCalledWith(
    'area.imatch."***=Juja Farm (North)"',
  );
  expect(listingsQuery.or).toHaveBeenCalledWith(
    expect.stringContaining("Juja Farm|juja-farm"),
  );
  expect(listingsQuery.or).toHaveBeenCalledWith(
    "listing_category.eq.residential,listing_category.is.null",
  );
  expect(listingsQuery.or).toHaveBeenCalledWith(
    "currency.eq.KES,currency.is.null",
  );
  const filterParams = new URLSearchParams({
    area,
    location: "juja",
    currency: "KES",
    residential: "1",
  });
  expect(rpc).toHaveBeenCalledWith(
    "reserve_search_alert_digest",
    expect.objectContaining({
      p_channel: "sms",
      p_payload: expect.objectContaining({
        text: expect.stringContaining(filterParams.toString()),
      }),
    }),
  );
});

test("an empty browse snapshot leaves legacy area and inferred KES outside matching", async () => {
  const { listingsQuery } = database({
    alerts: [{ ...alert, browse_filters: {} }],
  });
  expect((await GET(formRequest("frequency=daily"))).status).toBe(200);
  expect(listingsQuery.in).not.toHaveBeenCalledWith("area", expect.anything());
  expect(listingsQuery.eq).not.toHaveBeenCalledWith("currency", "KES");
  expect(listingsQuery.or).not.toHaveBeenCalled();
  expect(listingsQuery.lte).toHaveBeenCalledWith(
    "rent_amount",
    alert.price_max,
  );
});

test("recovery only drains durable jobs and never sends a job without fresh authorization", async () => {
  const { from, rpc } = database({ rejectBeginId: deliveries[0].id });
  jest.mocked(sendSearchAlertDigest).mockResolvedValueOnce("uncertain");
  const response = await GET(formRequest("frequency=recovery"));
  expect(response.status).toBe(503);
  expect(await response.json()).toMatchObject({
    success: false,
    alertsProcessed: 0,
    emailsSent: 0,
    smsSent: 0,
    review: 1,
  });
  expect(from).not.toHaveBeenCalled();
  expect(rpc).toHaveBeenCalledWith("claim_search_alert_digest", {
    p_frequency: "recovery",
    p_channels: ["email", "sms"],
    p_limit: 3,
  });
  expect(sendSearchAlertDigest).toHaveBeenCalledTimes(1);
  expect(sendSearchAlertDigest).toHaveBeenCalledWith(
    deliveries[1].id,
    "sms",
    deliveries[1].contact,
    deliveries[1].payload,
  );
});

test("does not reserve an unconfirmed channel and does not claim a disabled provider", async () => {
  const { rpc } = database({
    alerts: [{ ...alert, email_confirmed_at: null }],
    batch: [],
  });
  jest.mocked(searchAlertSmsConfigured).mockReturnValue(false);
  expect((await GET(formRequest("frequency=daily"))).status).toBe(200);
  expect(rpc).toHaveBeenCalledTimes(1);
  expect(rpc).toHaveBeenCalledWith("claim_search_alert_digest", {
    p_frequency: "daily",
    p_channels: ["email"],
    p_limit: 3,
  });
});

test("recovery still expires old jobs when both providers are unavailable", async () => {
  const { from, rpc } = database({ batch: [] });
  jest.mocked(searchAlertEmailConfigured).mockReturnValue(false);
  jest.mocked(searchAlertSmsConfigured).mockReturnValue(false);
  const response = await GET(formRequest("frequency=recovery"));
  expect(response.status).toBe(503);
  expect(await response.json()).toMatchObject({
    error: "Search alert delivery unavailable",
    hasMoreJobs: false,
  });
  expect(from).not.toHaveBeenCalled();
  expect(rpc).toHaveBeenCalledWith("claim_search_alert_digest", {
    p_frequency: "recovery",
    p_channels: [],
    p_limit: 3,
  });
  expect(sendSearchAlertDigest).not.toHaveBeenCalled();
});
