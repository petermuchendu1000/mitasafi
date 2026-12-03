import "server-only";

import { cache } from "react";
import { getCachedProviderId } from "@/lib/cache/queries";
import { getVisitFields, parseVisitTime } from "@/lib/booking-time";
import { PROVIDER_JOB_STATUS_TABS } from "@/lib/constants/booking";
import { createClient } from "@/lib/supabase/server";

export type AnalyticsRange = 3 | 6;

const monthLabel = new Intl.DateTimeFormat("en-KE", {
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

export function analyticsMonths(range: AnalyticsRange, now: Date) {
  const [year, month] = getVisitFields(now).date.split("-").map(Number);
  return Array.from({ length: range }, (_, index) => {
    const date = new Date(Date.UTC(year, month - range + index, 1));
    const key = date.toISOString().slice(0, 7);
    const start = parseVisitTime(`${key}-01`, "00:00")!.toISOString();
    return { key, start, label: monthLabel.format(date) };
  });
}

async function readRows<T extends { id: string }>(
  label: string,
  read: (
    after: string | undefined,
    limit: number,
  ) => PromiseLike<{ data: T[] | null; error: unknown }>,
) {
  const rows: T[] = [];
  let cursor: string | undefined;
  const limit = 500;
  try {
    while (true) {
      const { data, error } = await read(cursor, limit);
      if (error || !data) throw error ?? new Error("No data returned");
      rows.push(...data);
      if (data.length < limit) return rows;
      cursor = data[data.length - 1].id;
    }
  } catch (error) {
    console.error(`[Provider analytics] Could not load ${label}:`, error);
    return null;
  }
}

function reviewSummary(
  reviews: Array<{
    rating: string | null;
    quality_rating: string | null;
    communication_rating: string | null;
    timeliness_rating: string | null;
    professionalism_rating: string | null;
    value_rating: string | null;
  }>,
) {
  const ratings = reviews
    .map((review) => Number(review.rating))
    .filter((rating) => Number.isInteger(rating) && rating >= 1 && rating <= 5);
  const dimensions = [
    ["Quality", "quality_rating"],
    ["Communication", "communication_rating"],
    ["Timeliness", "timeliness_rating"],
    ["Professionalism", "professionalism_rating"],
    ["Value", "value_rating"],
  ] as const;
  return {
    count: ratings.length,
    average: ratings.length
      ? ratings.reduce((total, value) => total + value, 0) / ratings.length
      : 0,
    distribution: [5, 4, 3, 2, 1].map((value) => ({
      value,
      count: ratings.filter((rating) => rating === value).length,
    })),
    dimensions: dimensions.flatMap(([label, key]) => {
      const values = reviews
        .map((review) => Number(review[key]))
        .filter(
          (rating) => Number.isInteger(rating) && rating >= 1 && rating <= 5,
        );
      return values.length
        ? [
            {
              label,
              value:
                values.reduce((total, value) => total + value, 0) /
                values.length,
            },
          ]
        : [];
    }),
  };
}

export const getProviderAnalytics = cache(async (range: AnalyticsRange) => {
  const { providerId, error } = await getCachedProviderId();
  if (error || !providerId) return null;

  const now = new Date();
  const months = analyticsMonths(range, now);
  const start = months[0].start;
  const end = now.toISOString();
  const supabase = await createClient();
  const [jobs, payments, requests, reviews] = await Promise.all([
    readRows("completed jobs", (after, limit) => {
      const query = supabase
        .from("bookings")
        .select(
          "id, completed_at, service_id, service:services!service_id(name)",
        )
        .eq("provider_id", providerId)
        .in("status", PROVIDER_JOB_STATUS_TABS.completed)
        .gte("completed_at", start)
        .lte("completed_at", end)
        .order("id")
        .limit(limit);
      return after ? query.gt("id", after) : query;
    }),
    readRows("settled payments", (after, limit) => {
      const query = supabase
        .from("booking_payments")
        .select("id, confirmed_at, provider_amount")
        .eq("provider_id", providerId)
        .eq("status", "completed")
        .gte("confirmed_at", start)
        .lte("confirmed_at", end)
        .order("id")
        .limit(limit);
      return after ? query.gt("id", after) : query;
    }),
    readRows("requests", (after, limit) => {
      const query = supabase
        .from("bookings")
        .select("id, status, created_at, provider_responded_at")
        .eq("provider_id", providerId)
        .neq("status", "draft")
        .gte("created_at", start)
        .lte("created_at", end)
        .order("id")
        .limit(limit);
      return after ? query.gt("id", after) : query;
    }),
    readRows("reviews", (after, limit) => {
      const query = supabase
        .from("reviews")
        .select(
          "id, rating, quality_rating, communication_rating, timeliness_rating, professionalism_rating, value_rating",
        )
        .eq("provider_id", providerId)
        .eq("is_hidden", false)
        .gte("created_at", start)
        .lte("created_at", end)
        .order("id")
        .limit(limit);
      return after ? query.gt("id", after) : query;
    }),
  ]);

  const jobsByMonth = new Map<string, number>();
  const paymentCents = new Map<string, number>();
  const services = new Map<
    string,
    { id: string; name: string; count: number }
  >();
  for (const job of jobs ?? []) {
    if (!job.completed_at) continue;
    const key = getVisitFields(new Date(job.completed_at)).date.slice(0, 7);
    jobsByMonth.set(key, (jobsByMonth.get(key) ?? 0) + 1);
    const service = Array.isArray(job.service) ? job.service[0] : job.service;
    const existing = services.get(job.service_id);
    if (existing) existing.count += 1;
    else
      services.set(job.service_id, {
        id: job.service_id,
        name: service?.name || "Home service",
        count: 1,
      });
  }
  for (const payment of payments ?? []) {
    if (!payment.confirmed_at) continue;
    const key = getVisitFields(new Date(payment.confirmed_at)).date.slice(0, 7);
    paymentCents.set(
      key,
      (paymentCents.get(key) ?? 0) + Math.round(payment.provider_amount * 100),
    );
  }

  const responseMinutes = (requests ?? [])
    .flatMap((request) => {
      if (!request.created_at || !request.provider_responded_at) return [];
      const minutes =
        (Date.parse(request.provider_responded_at) -
          Date.parse(request.created_at)) /
        60_000;
      return Number.isFinite(minutes) && minutes >= 0 ? [minutes] : [];
    })
    .sort((a, b) => a - b);
  const middle = Math.floor(responseMinutes.length / 2);
  const median =
    responseMinutes.length === 0
      ? null
      : responseMinutes.length % 2
        ? responseMinutes[middle]
        : (responseMinutes[middle - 1] + responseMinutes[middle]) / 2;

  return {
    months: months.map(({ label, key }) => ({
      label,
      key,
      jobs: jobs === null ? null : (jobsByMonth.get(key) ?? 0),
      earnings: payments === null ? null : (paymentCents.get(key) ?? 0) / 100,
    })),
    completedJobs: jobs?.length ?? null,
    settledEarnings:
      payments === null
        ? null
        : [...paymentCents.values()].reduce(
            (total, value) => total + value,
            0,
          ) / 100,
    topServices:
      jobs === null
        ? null
        : [...services.values()]
            .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
            .slice(0, 5),
    requests:
      requests === null
        ? null
        : {
            total: requests.length,
            recordedResponses: responseMinutes.length,
            medianMinutes: median,
          },
    reviews: reviews === null ? null : reviewSummary(reviews),
  };
});
