import type { createClient } from "@/lib/supabase/server";
import { OPEN_MAINTENANCE_STATUSES } from "@/lib/landlord/portfolio";
import { addDays, civilFromISO, formatCivil } from "@/lib/landlord/rent-status";
import { canRespondToRepairCompletionDate } from "@/lib/repairs/completion";
import { canRespondOnRepairVisitDate } from "@/lib/repairs/visit";
import { tenantRepairHref } from "@/lib/tenant/repairs";
import type { TenantRepair } from "./RentClient";

const pageSize = 20;
const responseLimit = 3;
const repairColumns =
  "id, lease_id, title, category, description, status, urgency, reported_at, completed_at, scheduled_date, scheduled_time_slot, visit_version, visit_response, completion_version, completion_response";

export interface AwaitingRepairResponse {
  id: string;
  title: string;
  kind: "visit" | "completion";
  date: string;
  slot?: string | null;
}

export interface TenantRepairHistory {
  page: number;
  previousHref?: string;
  nextHref?: string;
}

export async function readTenantRepairOverview(
  supabase: Awaited<ReturnType<typeof createClient>>,
  {
    lease,
    day,
    leaseEnd,
    canRespond,
    requestedRepair,
    repairPage = 0,
  }: {
    lease: {
      id: string;
      tenant_id: string;
      unit_id: string;
      landlord_id: string;
      start_date: string;
    };
    day: string;
    leaseEnd: string | null;
    canRespond: boolean;
    requestedRepair?: string;
    repairPage?: number;
  },
) {
  const scope = () =>
    supabase
      .from("maintenance_requests")
      .select(repairColumns)
      .eq("tenant_id", lease.tenant_id)
      .eq("unit_id", lease.unit_id)
      .eq("landlord_id", lease.landlord_id);
  const sameHome = () => scope().or(`lease_id.eq.${lease.id},lease_id.is.null`);
  const exactLease = () => scope().eq("lease_id", lease.id);
  const byReportDate = (query: ReturnType<typeof scope>) =>
    query
      .order("reported_at", { ascending: false })
      .order("id", { ascending: false });

  async function awaitingResponse(): Promise<AwaitingRepairResponse[]> {
    const civilToday = civilFromISO(day);
    if (!canRespond || !civilToday) return [];

    const localTomorrow = formatCivil(addDays(civilToday, 1));
    const lastVisitDate =
      leaseEnd && civilFromISO(leaseEnd) ? leaseEnd : "9999-12-31";
    const [visits, completions] = await Promise.all([
      exactLease()
        .not("visit_version", "is", null)
        .is("visit_response", null)
        .or(`status.in.(${OPEN_MAINTENANCE_STATUSES.join(",")}),status.is.null`)
        .gte("scheduled_date", day)
        .lte("scheduled_date", lastVisitDate)
        .order("scheduled_date")
        .order("id")
        .limit(responseLimit),
      exactLease()
        .not("completion_version", "is", null)
        .is("completion_response", null)
        .in("status", ["completed", "closed"])
        .gte("completed_at", `${lease.start_date}T00:00:00+03:00`)
        .lt("completed_at", `${localTomorrow}T00:00:00+03:00`)
        .order("completed_at", { ascending: false })
        .order("id")
        .limit(responseLimit),
    ]);

    const pending: AwaitingRepairResponse[] = [];
    for (const row of visits.data ?? []) {
      if (
        row.scheduled_date &&
        row.visit_version &&
        canRespondOnRepairVisitDate(
          row.scheduled_date,
          row.status,
          leaseEnd,
          day,
        )
      ) {
        pending.push({
          id: row.id,
          title: row.title,
          kind: "visit",
          date: row.scheduled_date,
          slot: row.scheduled_time_slot,
        });
      }
    }
    for (const row of completions.data ?? []) {
      if (
        row.completed_at &&
        row.completion_version &&
        canRespondToRepairCompletionDate(
          row.status,
          row.completed_at,
          lease.start_date,
          leaseEnd,
          day,
        )
      ) {
        pending.push({
          id: row.id,
          title: row.title,
          kind: "completion",
          date: row.completed_at,
        });
      }
    }
    return pending.slice(0, responseLimit);
  }

  const [recent, selected, awaitingRepairResponse] = await Promise.all([
    byReportDate(sameHome()).limit(pageSize),
    requestedRepair ? sameHome().eq("id", requestedRepair).maybeSingle() : null,
    awaitingResponse(),
  ]);

  const recentRows = recent.data ?? [];
  const recentExactLeaseCount = recentRows.filter(
    (row) => row.lease_id === lease.id,
  ).length;
  const historyOffset =
    recentExactLeaseCount + Math.max(0, repairPage - 1) * pageSize;
  // The latest view retains the original legacy window. An older page reads
  // lease-bound requests only, so it cannot expand that legacy window.
  const older =
    !recent.error && (repairPage > 0 || recentRows.length === pageSize)
      ? await byReportDate(exactLease()).range(
          historyOffset,
          historyOffset + (repairPage ? pageSize : 0),
        )
      : null;
  const rows = repairPage ? (older?.data ?? []).slice(0, pageSize) : recentRows;
  const highlighted = selected?.data ?? null;
  const visible = highlighted
    ? [highlighted, ...rows.filter(({ id }) => id !== highlighted.id)]
    : rows;
  const maintenance: TenantRepair[] = visible.map((row) => {
    const leaseBound = row.lease_id === lease.id;
    return {
      id: row.id,
      title: row.title,
      description: leaseBound ? row.description : undefined,
      category: row.category,
      status: row.status,
      urgency: row.urgency,
      reportedAt: row.reported_at,
      completedAt: row.completed_at,
      supportsPhotos: leaseBound,
      scheduledDate: row.scheduled_date,
      scheduledTimeSlot: row.scheduled_time_slot,
      visit:
        leaseBound && row.visit_version
          ? { version: row.visit_version, response: row.visit_response }
          : undefined,
      completion:
        leaseBound && row.completion_version
          ? {
              version: row.completion_version,
              response: row.completion_response,
            }
          : undefined,
    };
  });
  const historyHref = (page: number) =>
    tenantRepairHref({ lease: lease.id, repairPage: page }) +
    (page ? "" : "#repair-history-heading");
  const previousHref = repairPage ? historyHref(repairPage - 1) : undefined;
  const hasOlder = (older?.data?.length ?? 0) > (repairPage ? pageSize : 0);
  const nextHref = hasOlder ? historyHref(repairPage + 1) : undefined;
  const repairHistory =
    previousHref || nextHref
      ? { page: repairPage, previousHref, nextHref }
      : undefined;

  return {
    maintenance,
    awaitingRepairResponse,
    repairHistory,
    highlightedRepairId: highlighted?.id,
    repairReadFailed: Boolean(recent.error || selected?.error || older?.error),
    requestedRepairUnavailable: Boolean(
      requestedRepair && !highlighted && !selected?.error,
    ),
  };
}
