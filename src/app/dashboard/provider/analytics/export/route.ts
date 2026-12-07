import {
  getProviderAnalytics,
  getProviderAnalyticsActor,
  parseAnalyticsPeriod,
} from "../actions";

const privateHeaders = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};

function safeLabel(value: string) {
  // Service names can be supplied by sellers. Preserve Unicode and block formula interpretation by spreadsheet apps.
  const normalized = value.replace(/[\t\r\n]/g, " ");
  const label = /^[\s\p{Cc}]*[=+@＝＋＠－-]/u.test(normalized)
    ? `'${normalized}`
    : normalized;
  return `"${label.replaceAll('"', '""')}"`;
}

function unit(metric: string) {
  if (metric.endsWith("_kes")) return "KES";
  if (metric.endsWith("_seconds")) return "seconds";
  if (metric === "average") return "stars";
  return "count";
}

export async function GET(request: Request) {
  if (!(await getProviderAnalyticsActor()))
    return new Response(null, { status: 403, headers: privateHeaders });

  const query = new URL(request.url).searchParams;
  const report = await getProviderAnalytics(
    parseAnalyticsPeriod(query.get("days"), query.get("months")),
  );
  if (!report)
    return new Response("Analytics unavailable.", {
      status: 503,
      headers: privateHeaders,
    });

  const range = `${report.from},${report.to}`;
  const csv = [
    "start_date_eat,end_date_eat,date_eat,section,group_key,group_label,metric,value,unit",
  ];
  function write(
    section: string,
    group: string,
    label: string,
    values: Record<string, number | null>,
    date = "",
  ) {
    for (const [metric, value] of Object.entries(values)) {
      csv.push(
        `${range},${date},${section},${group},${label},${metric},${value ?? ""},${unit(metric)}`,
      );
    }
  }
  write("totals", "", "", report.totals);
  write("reach", "", "", report.reach);
  for (const { day, reach, ...figures } of report.daily) {
    write("daily", "", "", figures, day);
    write("daily_reach", "", "", reach, day);
  }
  for (const { service_id, name, ...figures } of report.services)
    write("service", service_id, safeLabel(name), figures);
  for (const { platform, count } of report.social)
    write("social", platform, "", { count });
  write("reviews", "", "", {
    count: report.reviews.count,
    average: report.reviews.average,
  });
  for (const { rating, count } of report.reviews.distribution)
    write("rating", String(rating), "", { count });
  for (const { dimension, count, average } of report.reviews.dimensions)
    write("rating_dimension", dimension, "", { count, average });

  return new Response(`${csv.join("\r\n")}\r\n`, {
    headers: {
      ...privateHeaders,
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="mitasafi-provider-analytics-${report.from}-to-${report.to}.csv"`,
    },
  });
}
