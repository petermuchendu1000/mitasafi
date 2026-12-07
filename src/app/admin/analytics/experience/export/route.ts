import { requireAdmin } from "@/lib/identity/require-admin";
import {
  experienceStreams,
  getAdminMarketplaceExperience,
  parseExperienceDevice,
} from "@/lib/services/admin-marketplace-experience";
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
  const device = parseExperienceDevice(params.get("device"));
  const report = await getAdminMarketplaceExperience(days, device);
  if (!report)
    return new Response("Site experience report unavailable.", {
      status: 503,
      headers: privateHeaders,
    });

  const csv = [
    "start_date_eat,end_date_eat,date_eat,section,device,page_group,metric,bucket,observations",
  ];
  const range = `${report.from},${report.to}`;
  for (const row of report.rows) {
    csv.push(
      `${range},,experience,${device},${row.surface},${row.metric},${row.bucket},${row.count}`,
    );
  }
  for (const row of report.daily) {
    for (const stream of experienceStreams) {
      csv.push(`${range},${row.day},coverage,all,,${stream},,${row[stream]}`);
    }
  }
  return new Response(`${csv.join("\r\n")}\r\n`, {
    headers: {
      ...privateHeaders,
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="mitasafi-experience-${device}-${report.from}-to-${report.to}.csv"`,
    },
  });
}
