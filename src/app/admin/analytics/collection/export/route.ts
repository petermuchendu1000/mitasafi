import { requireAdmin } from "@/lib/identity/require-admin";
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

export async function GET(request: Request) {
  const { error, userId } = await requireAdmin();
  if (error || !userId)
    return new Response(null, { status: 403, headers: privateHeaders });

  const period = parseMarketplaceSignalsPeriod(
    new URL(request.url).searchParams.get("days"),
  );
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

  return new Response(`${rows.join("\r\n")}\r\n`, {
    headers: {
      ...privateHeaders,
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="mitasafi-collection-${data.from}-to-${data.to}.csv"`,
    },
  });
}
