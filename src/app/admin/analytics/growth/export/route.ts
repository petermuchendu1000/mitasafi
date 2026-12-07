import { requireAdmin } from "@/lib/identity/require-admin";
import { getAdminMarketplaceGrowth } from "@/lib/services/admin-marketplace-growth";
import { parseMarketplaceSignalsPeriod } from "@/lib/services/admin-marketplace-signals";

const privateHeaders = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};

export async function GET(request: Request) {
  const { userId, error } = await requireAdmin();
  if (error || !userId)
    return new Response(null, { status: 403, headers: privateHeaders });

  const days = parseMarketplaceSignalsPeriod(
    new URL(request.url).searchParams.get("days"),
  );
  const report = await getAdminMarketplaceGrowth(days);
  if (!report)
    return new Response("Acquisition and onboarding report unavailable.", {
      status: 503,
      headers: privateHeaders,
    });

  const csv = [
    "start_date_eat,end_date_eat,date_eat,section,kind,bucket,count",
  ];
  const range = `${report.from},${report.to}`;
  for (const row of report.rows)
    csv.push(`${range},,breakdown,${row.kind},${row.bucket},${row.count}`);
  for (const row of report.daily) {
    csv.push(`${range},${row.day},daily,entry,,${row.entries}`);
    csv.push(`${range},${row.day},daily,campaign,,${row.campaigns}`);
    csv.push(`${range},${row.day},daily,onboarding,,${row.onboarding}`);
  }
  return new Response(`${csv.join("\r\n")}\r\n`, {
    headers: {
      ...privateHeaders,
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="mitasafi-growth-${report.from}-to-${report.to}.csv"`,
    },
  });
}
