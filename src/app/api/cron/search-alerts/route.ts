/**
 * SCHEDULED BY .github/workflows/search-alerts.yml. The recovery schedule
 * only processes durable jobs and does not generate new digests.
 *
 * Each channel has its own HIGH-WATER MARK over listings.published_at.
 * last_notified_at is the email cursor. SMS uses last_sms_notified_at.
 * Provider acceptance advances the channel cursor to the reserved digest
 * boundary and records a separate send time in the database.
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { authorizeCronRequest } from "@/lib/security/cron-auth";
import { siteUrl } from "@/lib/site/urls";
import { findPlace } from "@/lib/site/places";
import { listingPrice, listingPriceColumn } from "@/lib/listings/intent";
import {
  listingAreaFilter,
  listingKesFilter,
  listingKeywordFilter,
  listingLocationFilter,
  residentialListingFilter,
} from "@/lib/listings/search-filters";
import { searchAlertActionUrl } from "@/lib/search-alerts/action-links";
import {
  type SearchAlertChannel,
  type SearchAlertDeliveryPayload,
  searchAlertEmailConfigured,
  searchAlertSmsConfigured,
  sendSearchAlertDigest,
} from "@/lib/search-alerts/delivery-provider";
import {
  alertWindowStart,
  selectDigest,
  type AlertFrequency,
} from "@/lib/search-alerts/window";

export const runtime = "nodejs";
export const maxDuration = 80;

const alertPageSize = 9;
const listingScanSize = 500;
const deliveryBatchSize = 3;
const uuid = z.string().uuid();
const channel = z.enum(["email", "sms"]);
const deliveryPayload = z.object({
  listings: z.array(uuid).min(1).max(2000),
  text: z.string().min(1),
  unsubscribe_url: z.string().url(),
});
const jobs = z.object({
  review: z.number().int().nonnegative(),
  jobs: z
    .array(
      z.object({
        id: uuid,
        lease_token: uuid,
        alert_id: uuid,
        channel,
        contact: z.string(),
        payload: deliveryPayload,
        window_expires_at: z.string().datetime({ offset: true }),
      }),
    )
    .max(deliveryBatchSize),
});
const alertRow = z.object({
  id: uuid,
  intent: z.enum(["rent", "sale"]).default("rent"),
  areas: z.array(z.string()).nullable(),
  property_types: z.array(z.string()).nullable(),
  bedrooms_min: z.number().nullable(),
  bedrooms_max: z.number().nullable(),
  price_min: z.number().nullable(),
  price_max: z.number().nullable(),
  verified_only: z.boolean().nullable(),
  available_now: z.boolean().nullable(),
  has_tour: z.boolean(),
  search_query: z.string().nullable(),
  browse_filters: z
    .object({
      area: z.string().optional(),
      location: z.string().optional(),
      currency: z.literal("KES").optional(),
      residential: z.boolean().optional(),
    })
    .nullable(),
  notify_email: z.boolean().nullable(),
  notify_sms: z.boolean().nullable(),
  email_confirmed_at: z.string().nullable(),
  sms_confirmed_at: z.string().nullable(),
  last_notified_at: z.string().nullable(),
  last_sms_notified_at: z.string().nullable(),
});
const listingRow = z.object({
  id: uuid,
  title: z.string().nullable(),
  area: z.string().nullable(),
  bedrooms: z.number().nullable(),
  currency: z.string().nullable(),
  intent: z.enum(["rent", "sale"]).default("rent"),
  rent_amount: z.number().nullable(),
  sale_price: z.number().nullable().default(null),
  published_at: z.string().datetime({ offset: true }),
});
const reserveResult = z.object({
  status: z.enum(["queued", "busy", "unavailable", "stale", "review"]),
});
const beginResult = z.object({ status: z.enum(["ready", "stale"]) });
const finishResult = z.object({
  status: z.enum(["sent", "queued", "review", "failed", "stale"]),
});

type Admin = ReturnType<typeof createAdminClient>;
type Alert = z.infer<typeof alertRow>;
type Listing = z.infer<typeof listingRow>;

function line(value: string | null, limit: number) {
  return (
    value
      ?.replace(/[\r\n\t]+/g, " ")
      .trim()
      .slice(0, limit) || ""
  );
}

function listingUrl(listing: Listing) {
  // The detail route resolves a full UUID exactly, even for legacy links.
  return siteUrl(`/listings/${listing.id}`);
}

function browseUrl(alert: Alert) {
  const params = new URLSearchParams();
  if (alert.intent === "sale") params.set("intent", "sale");
  const filters = alert.browse_filters;
  if (filters) {
    if (filters.area) params.set("area", filters.area);
    if (filters.location) params.set("location", filters.location);
    if (filters.currency) params.set("currency", filters.currency);
    if (filters.residential) params.set("residential", "1");
  } else {
    if (alert.areas?.length === 1) params.set("area", alert.areas[0]);
    if (alert.price_min !== null || alert.price_max !== null)
      params.set("currency", "KES");
  }
  if (alert.property_types?.length === 1)
    params.set("type", alert.property_types[0]);
  if (alert.bedrooms_min !== null || alert.bedrooms_max !== null) {
    if (
      alert.bedrooms_min !== null &&
      alert.bedrooms_min === alert.bedrooms_max
    ) {
      params.set("bedrooms", String(alert.bedrooms_min));
    } else if (alert.bedrooms_max === null && alert.bedrooms_min !== null) {
      params.set("beds", String(alert.bedrooms_min));
    } else {
      if (alert.bedrooms_min !== null)
        params.set("bedroomsMin", String(alert.bedrooms_min));
      if (alert.bedrooms_max !== null)
        params.set("bedroomsMax", String(alert.bedrooms_max));
    }
  }
  if (alert.price_min !== null) params.set("minPrice", String(alert.price_min));
  if (alert.price_max !== null) params.set("maxPrice", String(alert.price_max));
  if (alert.verified_only) params.set("verified", "true");
  if (alert.available_now) params.set("available", "true");
  if (alert.has_tour) params.set("tour", "true");
  if (alert.search_query) params.set("q", alert.search_query);
  return siteUrl(
    params.size ? `/properties?${params.toString()}` : "/properties",
  );
}

function buildPayload(
  alert: Alert,
  channel: SearchAlertChannel,
  listings: Listing[],
): SearchAlertDeliveryPayload | null {
  const unsubscribeUrl = searchAlertActionUrl(
    alert.id,
    channel === "email" ? "unsubscribe-email" : "unsubscribe-sms",
  );
  if (!unsubscribeUrl) return null;
  const matches = listings.length;
  const isSale = alert.intent === "sale";
  const label = isSale
    ? matches === 1
      ? "new property for sale"
      : "new properties for sale"
    : matches === 1
      ? "new rental match"
      : "new rental matches";
  let text: string;
  if (channel === "sms") {
    const destination =
      matches === 1 ? listingUrl(listings[0]) : browseUrl(alert);
    text = `MitaSafi: ${matches} ${label}.\n${destination}\nStop SMS: ${unsubscribeUrl}`;
  } else {
    const links = listings.map((listing) => {
      const currency = line(listing.currency, 3) || "KES";
      const price = listingPrice(listing);
      const priceText =
        price === null
          ? ""
          : `${currency} ${price.toLocaleString("en-KE")}${isSale ? "" : " per month"}`;
      const details = [line(listing.area, 70), priceText]
        .filter(Boolean)
        .join(" · ");
      const fallback = isSale ? "Property for sale" : "Rental listing";
      return `${line(listing.title, 110) || fallback}${details ? `\n${details}` : ""}\n${listingUrl(listing)}`;
    });
    const preface = `MitaSafi found ${matches} ${label}.`;
    const stop = `Stop email alerts: ${unsubscribeUrl}`;
    text = [preface, links.join("\n\n"), stop].join("\n\n");
    // Preserve every URL in a large same-millisecond group without making
    // the immutable payload too large to reserve.
    if (Buffer.byteLength(text, "utf8") > 60_000) {
      text = [preface, listings.map(listingUrl).join("\n"), stop].join("\n\n");
    }
  }
  return {
    listings: listings.map(({ id }) => id),
    text,
    unsubscribe_url: unsubscribeUrl,
  };
}

function availableChannels(): SearchAlertChannel[] {
  const channels: SearchAlertChannel[] = [];
  if (searchAlertEmailConfigured()) channels.push("email");
  if (searchAlertSmsConfigured()) channels.push("sms");
  return channels;
}

function matchesChannel(alert: Alert, channel: SearchAlertChannel) {
  return channel === "email"
    ? Boolean(alert.notify_email && alert.email_confirmed_at)
    : Boolean(alert.notify_sms && alert.sms_confirmed_at);
}

function findAlerts(
  db: Admin,
  frequency: AlertFrequency,
  channels: SearchAlertChannel[],
  after: string | null,
) {
  const eligible = channels
    .map((channel) =>
      channel === "email"
        ? "and(notify_email.eq.true,email_confirmed_at.not.is.null,email_delivery_needs_review.eq.false)"
        : "and(notify_sms.eq.true,sms_confirmed_at.not.is.null,sms_delivery_needs_review.eq.false)",
    )
    .join(",");
  const query = db
    .from("search_alerts")
    .select(
      "id,intent,areas,property_types,bedrooms_min,bedrooms_max,price_min,price_max,verified_only,available_now,has_tour,search_query,browse_filters,notify_email,notify_sms,email_confirmed_at,sms_confirmed_at,last_notified_at,last_sms_notified_at",
    )
    .eq("is_active", true)
    .eq("frequency", frequency)
    .or(eligible)
    .order("id", { ascending: true })
    .limit(alertPageSize + 1);
  return (after ? query.gt("id", after) : query).abortSignal(
    AbortSignal.timeout(4_000),
  );
}

async function findMatches(db: Admin, alert: Alert, since: Date, now: Date) {
  // Cursor precision is one millisecond. A match just above the stored
  // instant but still in its millisecond was selected with the earlier tie.
  const firstNewMs = new Date(since.getTime() + 1).toISOString();
  const priceColumn = listingPriceColumn(alert.intent);
  let query = db
    .from("listings_public")
    .select("id,title,area,bedrooms,currency,intent,rent_amount,sale_price,published_at")
    .eq("status", "active")
    .eq("intent", alert.intent)
    .gte("published_at", firstNewMs)
    .lt("published_at", now.toISOString())
    .order("published_at", { ascending: true })
    .order("id", { ascending: true })
    .limit(listingScanSize);
  const filters = alert.browse_filters;
  if (filters) {
    if (filters.area) query = query.or(listingAreaFilter(filters.area));
    if (filters.location) {
      const place = findPlace(filters.location);
      if (!place) throw new Error("Saved search location unavailable");
      query = query.or(listingLocationFilter(place.areas));
    }
    if (filters.residential) query = query.or(residentialListingFilter);
    if (filters.currency) query = query.or(listingKesFilter);
  } else {
    if (alert.areas?.length) query = query.in("area", alert.areas);
    if (alert.price_min !== null || alert.price_max !== null)
      query = query.eq("currency", "KES");
  }
  if (alert.property_types?.length)
    query = query.in("property_type", alert.property_types);
  if (alert.bedrooms_min !== null)
    query = query.gte("bedrooms", alert.bedrooms_min);
  if (alert.bedrooms_max !== null)
    query = query.lte("bedrooms", alert.bedrooms_max);
  if (alert.price_min !== null)
    query = query.gte(priceColumn, alert.price_min);
  if (alert.price_max !== null)
    query = query.lte(priceColumn, alert.price_max);
  if (alert.verified_only) query = query.eq("is_verified", true);
  if (alert.available_now) query = query.eq("available_now", true);
  if (alert.has_tour) query = query.eq("has_tour", true);
  if (alert.search_query)
    query = query.or(listingKeywordFilter(alert.search_query));
  const result = await query.abortSignal(AbortSignal.timeout(4_000));
  const rows = z.array(listingRow).safeParse(result.data);
  if (result.error || !rows.success)
    throw new Error("Listing search unavailable");

  if (rows.data.length < listingScanSize) return rows.data;
  // The last millisecond in a full query may continue past its row limit.
  // Deliver earlier groups first and leave the unproved group for next time.
  const boundary = Date.parse(rows.data[rows.data.length - 1].published_at);
  const complete = rows.data.filter(
    (listing) => Date.parse(listing.published_at) < boundary,
  );
  if (complete.length === 0)
    throw new Error("Search alert publication group exceeds the scan limit");
  return complete;
}

async function reserve(
  db: Admin,
  alert: Alert,
  frequency: AlertFrequency,
  channel: SearchAlertChannel,
  now: Date,
) {
  const cursor =
    channel === "email" ? alert.last_notified_at : alert.last_sms_notified_at;
  const since = alertWindowStart(
    { id: alert.id, last_notified_at: cursor },
    frequency,
    now,
  );
  const matches = await findMatches(db, alert, since, now);
  const digest = selectDigest(matches, since);
  if (!digest.nextWatermark) return [];
  const payload = buildPayload(alert, channel, digest.listings);
  if (!payload) throw new Error("Search alert stop link unavailable");
  const result = await db
    .rpc("reserve_search_alert_digest", {
      p_alert_id: alert.id,
      p_channel: channel,
      p_expected_cursor: cursor,
      p_next_cursor: digest.nextWatermark,
      p_payload: { ...payload },
    })
    .abortSignal(AbortSignal.timeout(4_000));
  const stored = reserveResult.safeParse(result.data);
  if (result.error || !stored.success)
    throw new Error("Search alert reservation unavailable");
  return stored.data.status === "queued" ? payload.listings : [];
}

async function deliver(
  db: Admin,
  frequency: AlertFrequency | "recovery",
  channels: SearchAlertChannel[],
) {
  const result = await db
    .rpc("claim_search_alert_digest", {
      p_frequency: frequency,
      p_channels: channels,
      p_limit: deliveryBatchSize,
    })
    .abortSignal(AbortSignal.timeout(4_000));
  const batch = jobs.safeParse(result.data);
  if (result.error || !batch.success)
    throw new Error("Search alert queue unavailable");
  const counts = {
    emailsSent: 0,
    smsSent: 0,
    queued: 0,
    review: batch.data.review,
    errors: 0,
  };
  for (const job of batch.data.jobs) {
    try {
      if (
        !channels.includes(job.channel) ||
        Date.parse(job.window_expires_at) <= Date.now()
      )
        continue;
      const ownership = { p_id: job.id, p_lease_token: job.lease_token };
      const begin = await db
        .rpc("begin_search_alert_digest", ownership)
        .abortSignal(AbortSignal.timeout(3_000));
      const started = beginResult.safeParse(begin.data);
      if (begin.error || !started.success)
        throw new Error("Search alert send authorization unavailable");
      if (started.data.status !== "ready") continue;

      const outcome = await sendSearchAlertDigest(
        job.id,
        job.channel,
        job.contact,
        job.payload,
      );
      const finish = await db
        .rpc("finish_search_alert_digest", {
          ...ownership,
          p_outcome: outcome,
        })
        .abortSignal(AbortSignal.timeout(4_000));
      const stored = finishResult.safeParse(finish.data);
      if (finish.error || !stored.success)
        throw new Error("Search alert result unavailable");
      if (stored.data.status === "sent") {
        if (job.channel === "email") counts.emailsSent++;
        else counts.smsSent++;
      } else if (stored.data.status === "queued") counts.queued++;
      else if (
        stored.data.status === "review" ||
        stored.data.status === "failed"
      )
        counts.review++;
    } catch {
      counts.errors++;
    }
  }
  return {
    ...counts,
    hasMoreJobs: batch.data.jobs.length === deliveryBatchSize,
  };
}

export async function GET(request: NextRequest) {
  if (!authorizeCronRequest(request.headers).authorized) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { searchParams } = new URL(request.url);
  const frequency = searchParams.get("frequency") || "instant";
  const after = searchParams.get("cursor");
  if (
    (!["instant", "daily", "weekly"].includes(frequency) &&
      frequency !== "recovery") ||
    (after && (!uuid.safeParse(after).success || frequency === "recovery"))
  ) {
    return NextResponse.json(
      { error: "Invalid frequency or cursor" },
      { status: 400 },
    );
  }
  const selected = frequency as AlertFrequency | "recovery";
  const channels = availableChannels();

  try {
    const db = createAdminClient();
    const now = new Date();
    const listings = new Set<string>();
    let alertsProcessed = 0;
    let errors = 0;
    let nextCursor: string | null = null;
    if (selected !== "recovery" && channels.length > 0) {
      const result = await findAlerts(db, selected, channels, after);
      const alerts = z.array(alertRow).safeParse(result.data);
      if (result.error || !alerts.success)
        throw new Error("Search alerts unavailable");
      const page = alerts.data.slice(0, alertPageSize);
      if (alerts.data.length > alertPageSize)
        nextCursor = page[page.length - 1].id;
      for (let index = 0; index < page.length; index += 3) {
        await Promise.all(
          page.slice(index, index + 3).map(async (alert) => {
            const reservations = await Promise.allSettled(
              channels
                .filter((channel) => matchesChannel(alert, channel))
                .map((channel) => reserve(db, alert, selected, channel, now)),
            );
            let matched = false;
            for (const reservation of reservations) {
              if (reservation.status === "rejected") errors++;
              else if (reservation.value.length > 0) {
                matched = true;
                for (const id of reservation.value) listings.add(id);
              }
            }
            if (matched) alertsProcessed++;
          }),
        );
      }
    }
    const delivery = await deliver(db, selected, channels);
    const success =
      channels.length > 0 &&
      errors + delivery.errors === 0 &&
      delivery.review === 0;
    return NextResponse.json(
      {
        success,
        frequency,
        ...(!channels.length && { error: "Search alert delivery unavailable" }),
        newListings: listings.size,
        alertsProcessed,
        nextCursor,
        ...delivery,
        errors: errors + delivery.errors,
      },
      { status: success ? 200 : 503, headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return NextResponse.json(
      { error: "Search alert processing unavailable" },
      { status: 503 },
    );
  }
}
