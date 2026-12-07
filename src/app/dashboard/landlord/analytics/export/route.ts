import { toCsv } from "@/lib/landlord/reports";
import {
  getLandlordAnalytics,
  getLandlordAnalyticsActor,
  parseLandlordAnalyticsFilters,
} from "../actions";

const privateHeaders = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};
const headers = [
  "start_date_eat",
  "end_date_eat",
  "date_eat",
  "section",
  "listing_page",
  "listing_id",
  "listing_title",
  "metric",
  "value",
  "unit",
];

function safeListingTitle(value: string) {
  const title = value.replace(/[\t\r\n]/g, " ");
  return /^[=+@-]/.test(title.normalize("NFKC").trimStart())
    ? `'${title}`
    : title;
}

export async function GET(request: Request) {
  if (!(await getLandlordAnalyticsActor()))
    return new Response(null, { status: 403, headers: privateHeaders });

  const query = new URL(request.url).searchParams;
  const { period, page } = parseLandlordAnalyticsFilters(
    query.get("days"),
    query.get("page"),
  );
  const report = await getLandlordAnalytics(period, page);
  if (!report)
    return new Response("Analytics unavailable.", {
      status: 503,
      headers: privateHeaders,
    });

  const csv: (string | number | null)[][] = [];
  const { from, to } = report;
  function write(
    section: string,
    fields: Record<string, number | string | null>,
    options: { date?: string; listing?: { id: string; title: string } } = {},
  ) {
    const { listing, date = "" } = options;
    for (const [key, value] of Object.entries(fields)) {
      const metric =
        key === "rent_payments" ? "rent_payments_on_kes_units" : key;
      const unit =
        typeof value === "string"
          ? ""
          : metric.endsWith("_kes")
            ? "KES"
            : metric.endsWith("_seconds")
              ? "seconds"
              : "count";
      csv.push([
        from,
        to,
        date,
        section,
        listing ? page : "",
        listing?.id ?? "",
        listing ? safeListingTitle(listing.title) : "",
        metric,
        value,
        unit,
      ]);
    }
  }
  write("totals", report.totals);
  write("reach", report.reach);
  const { active_leases, ...portfolio } = report.portfolio;
  write("portfolio", {
    ...portfolio,
    live_leases_including_pending_signature: active_leases,
  });
  for (const { day, reach, ...fields } of report.daily) {
    write("daily", fields, { date: day });
    write("daily_reach", reach, { date: day });
  }
  for (const { id, title, reach, ...fields } of report.listings) {
    const listing = { id, title };
    write("listing", fields, { listing });
    write("listing_reach", reach, { listing });
  }

  return new Response(`${toCsv(headers, csv)}\r\n`, {
    headers: {
      ...privateHeaders,
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="mitasafi-landlord-analytics-${report.from}-to-${report.to}-page-${page}.csv"`,
    },
  });
}
