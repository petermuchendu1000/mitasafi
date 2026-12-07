import { requireAdmin } from "@/lib/identity/require-admin";
import { getAdminMarketplaceJourney } from "@/lib/services/admin-marketplace-journey";
import { parseMarketplaceSignalsPeriod } from "@/lib/services/admin-marketplace-signals";

const privateHeaders = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};

export async function GET(request: Request) {
  const { userId, error } = await requireAdmin();
  if (error || !userId)
    return new Response(null, { status: 403, headers: privateHeaders });

  const period = parseMarketplaceSignalsPeriod(
    new URL(request.url).searchParams.get("days"),
  );
  const report = await getAdminMarketplaceJourney(period);
  if (!report) {
    return new Response("Journey report unavailable.", {
      status: 503,
      headers: privateHeaders,
    });
  }

  const range = `${report.from},${report.to}`;
  const csv = [
    "start_date_eat,end_date_eat,date_eat,record_type,page_group,kind,bucket,samples,units",
  ];
  for (const row of report.rows) {
    csv.push(
      `${range},,breakdown,${row.surface},${row.kind},${row.bucket},${row.samples},${row.units}`,
    );
  }
  for (const day of report.daily) {
    csv.push(
      `${range},${day.day},daily,,page_views,,${day.views},${day.views}`,
    );
    csv.push(
      `${range},${day.day},daily,,active_seconds,,,${day.active_seconds}`,
    );
  }

  return new Response(`${csv.join("\r\n")}\r\n`, {
    headers: {
      ...privateHeaders,
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="mitasafi-journeys-${report.from}-to-${report.to}.csv"`,
    },
  });
}
