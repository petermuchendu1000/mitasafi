import { requireAdmin } from "@/lib/identity/require-admin";
import {
  getAdminMarketplaceDemand,
  parseDemandFilters,
} from "@/lib/services/admin-marketplace-demand";
import { parseMarketplaceSignalsPeriod } from "@/lib/services/admin-marketplace-signals";

const privateHeaders = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};

export async function GET(request: Request) {
  const { userId, error } = await requireAdmin();
  if (error || !userId)
    return new Response(null, { status: 403, headers: privateHeaders });

  const params = new URL(request.url).searchParams;
  const days = parseMarketplaceSignalsPeriod(params.get("days"));
  const { market, axis } = parseDemandFilters(
    params.get("market"),
    params.get("axis"),
  );
  const report = await getAdminMarketplaceDemand(days, market, axis);
  if (!report)
    return new Response("Search demand report unavailable.", {
      status: 503,
      headers: privateHeaders,
    });

  const csv = [
    "start_date_eat,end_date_eat,date_eat,market,axis,section,bucket,matches,no_matches,unavailable",
  ];
  const range = `${report.from},${report.to}`;
  const { totals } = report;
  csv.push(
    `${range},,${market},${axis},total,,${totals.matches},${totals.no_matches},${totals.unavailable}`,
  );
  for (const row of [...report.rows].sort((a, b) =>
    a.bucket.localeCompare(b.bucket),
  )) {
    csv.push(
      `${range},,${market},${axis},breakdown,${row.bucket},${row.matches},${row.no_matches},${row.unavailable}`,
    );
  }
  for (const row of report.daily) {
    csv.push(
      `${range},${row.day},${market},${axis},daily,,${row.matches},${row.no_matches},${row.unavailable}`,
    );
  }
  return new Response(`${csv.join("\r\n")}\r\n`, {
    headers: {
      ...privateHeaders,
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="mitasafi-demand-${market}-${axis}-${report.from}-to-${report.to}.csv"`,
    },
  });
}
