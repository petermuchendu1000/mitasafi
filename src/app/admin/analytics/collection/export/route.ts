import {
  marketplaceEngagementDevices,
  parseEngagementFilters,
} from "@/lib/analytics/engagement";
import { requireAdmin } from "@/lib/identity/require-admin";
import { getAdminMarketplaceEngagement } from "@/lib/services/admin-marketplace-engagement";
import {
  getAdminMarketplaceSignals,
  marketplaceOperationLabels,
  parseMarketplaceSignalsPeriod,
  type MarketplaceOperation,
} from "@/lib/services/admin-marketplace-signals";

const privateHeaders = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};

function csvResponse(rows: string[], filename: string) {
  return new Response(`${rows.join("\r\n")}\r\n`, {
    headers: {
      ...privateHeaders,
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
    },
  });
}

export async function GET(request: Request) {
  const { error, userId } = await requireAdmin();
  if (error || !userId)
    return new Response(null, { status: 403, headers: privateHeaders });

  const params = new URL(request.url).searchParams;
  const period = parseMarketplaceSignalsPeriod(params.get("days"));
  if (params.get("report") === "engagement") {
    const { metric, surface } = parseEngagementFilters(
      params.get("metric"),
      params.get("surface"),
    );
    const report = await getAdminMarketplaceEngagement(period, metric, surface);
    if (!report)
      return new Response("Device and hour report unavailable.", {
        status: 503,
        headers: privateHeaders,
      });

    const rows = [
      "start_date_eat,end_date_eat,metric,page_group,breakdown,weekday_iso,hour_eat,device,count",
    ];
    const prefix = `${report.from},${report.to},${metric},${surface}`;
    report.week.forEach((day, weekday) => {
      day.forEach((count, hour) =>
        rows.push(`${prefix},hour,${weekday + 1},${hour},,${count}`),
      );
    });
    for (const device of marketplaceEngagementDevices) {
      rows.push(`${prefix},device,,,${device},${report.devices[device]}`);
    }
    rows.push(`${prefix},daily_only,,,,${report.unsegmented}`);
    return csvResponse(
      rows,
      `mitasafi-engagement-${report.from}-to-${report.to}.csv`,
    );
  }
  const { data } = await getAdminMarketplaceSignals(period);
  if (!data)
    return new Response("Collection report unavailable.", {
      status: 503,
      headers: privateHeaders,
    });

  const operationKeys = Object.keys(
    marketplaceOperationLabels,
  ) as MarketplaceOperation[];
  // Dates and event/page keys come from the validated report schema, and each
  // value is a nonnegative integer. No user-entered cells reach the CSV.
  const rows = ["date_eat,source,page_group,event,count"];
  for (const { day, surface, event, count } of data.interactionRows) {
    rows.push(`${day},interaction,${surface},${event},${count}`);
  }
  for (const day of data.days) {
    for (const event of operationKeys) {
      rows.push(
        `${day.date},marketplace_record,,${event},${day.operationCounts[event]}`,
      );
    }
  }

  return csvResponse(
    rows,
    `mitasafi-collection-${data.from}-to-${data.to}.csv`,
  );
}
