import { requireAdmin } from "@/lib/identity/require-admin";
import {
  getAdminMarketplaceProgression,
  rentalStateKeys,
  serviceMilestoneKeys,
  serviceStateKeys,
} from "@/lib/services/admin-marketplace-progression";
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
  const report = await getAdminMarketplaceProgression(period);
  if (!report) {
    return new Response("Progression report unavailable.", {
      status: 503,
      headers: privateHeaders,
    });
  }

  const range = `${report.from},${report.to}`;
  const csv = [
    "start_date_eat,end_date_eat,cohort_date_eat,workflow,section,metric,value,unit",
  ];
  const { services, rentals } = report;
  csv.push(`${range},,services,cohort,requested,${services.requested},records`);
  csv.push(`${range},,rentals,cohort,applied,${rentals.applied},records`);
  for (const key of serviceMilestoneKeys)
    csv.push(`${range},,services,milestone,${key},${services[key]},records`);
  for (const key of serviceStateKeys)
    csv.push(
      `${range},,services,current_state,${key},${services[key]},records`,
    );
  for (const key of rentalStateKeys)
    csv.push(`${range},,rentals,current_state,${key},${rentals[key]},records`);
  csv.push(
    `${range},,services,timing,response_samples,${services.response_samples},records`,
  );
  csv.push(
    `${range},,services,timing,response_p50_seconds,${services.response_p50_seconds ?? ""},seconds`,
  );
  csv.push(
    `${range},,services,timing,response_p90_seconds,${services.response_p90_seconds ?? ""},seconds`,
  );
  csv.push(
    `${range},,rentals,timing,decision_samples,${rentals.decision_samples},records`,
  );
  csv.push(
    `${range},,rentals,timing,decision_p50_seconds,${rentals.decision_p50_seconds ?? ""},seconds`,
  );
  csv.push(
    `${range},,rentals,timing,decision_p90_seconds,${rentals.decision_p90_seconds ?? ""},seconds`,
  );
  for (const { day, requested, completed, applied, approved } of report.daily) {
    csv.push(`${range},${day},services,daily,requested,${requested},records`);
    csv.push(`${range},${day},services,daily,completed,${completed},records`);
    csv.push(`${range},${day},rentals,daily,applied,${applied},records`);
    csv.push(`${range},${day},rentals,daily,approved,${approved},records`);
  }

  return new Response(`${csv.join("\r\n")}\r\n`, {
    headers: {
      ...privateHeaders,
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="mitasafi-progression-${report.from}-to-${report.to}.csv"`,
    },
  });
}
