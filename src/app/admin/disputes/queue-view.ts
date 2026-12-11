import { z } from "zod";
import type { AdminDisputeQueueFilters } from "@/lib/services/admin-disputes";

export const disputeQueuePath = "/admin/disputes";
export const disputeQueuePageSize = 20;

export type DisputeQueueParams = {
  status?: string | string[];
  priority?: string | string[];
  page?: string | string[];
  reference?: string | string[];
};

type QueueView = Omit<AdminDisputeQueueFilters, "pageSize">;

export const disputeQueueStatuses = [
  { status: "active", label: "Open cases", empty: "No open disputes" },
  { status: "open", label: "New", empty: "No new disputes" },
  {
    status: "investigating",
    label: "Under review",
    empty: "No disputes under review",
  },
  { status: "resolved", label: "Resolved", empty: "No resolved disputes" },
  { status: "closed", label: "Closed", empty: "No closed disputes" },
  {
    status: "follow-up",
    label: "Booking follow-up",
    empty: "No bookings need follow-up",
  },
  {
    status: "refund-review",
    label: "Booking refunds",
    empty: "No refunds awaiting follow-up",
  },
  { status: "all", label: "All", empty: "No disputes yet" },
] as const satisfies ReadonlyArray<{
  status: QueueView["status"];
  label: string;
  empty: string;
}>;

export function readDisputeQueueView(params: DisputeQueueParams): QueueView {
  const rawPage =
    typeof params.page === "string" && /^\d+$/.test(params.page)
      ? Number(params.page)
      : 1;
  const status =
    disputeQueueStatuses.find((option) => option.status === params.status)
      ?.status ?? "active";
  const reference = z.string().trim().uuid().safeParse(params.reference);

  return {
    status,
    priority: params.priority === "urgent" ? "urgent" : "all",
    page:
      Number.isSafeInteger(rawPage) && rawPage > 0 && rawPage <= 1_000_000
        ? rawPage
        : 1,
    reference: reference.success ? reference.data.toLowerCase() : undefined,
  };
}

export function disputeQueueHref(view: QueueView, caseId?: string) {
  const params = new URLSearchParams();
  if (view.status !== "active") params.set("status", view.status);
  if (view.priority !== "all") params.set("priority", view.priority);
  if (view.reference) params.set("reference", view.reference);
  if (view.page > 1) params.set("page", String(view.page));
  const path = caseId
    ? disputeQueuePath + "/" + encodeURIComponent(caseId)
    : disputeQueuePath;
  const query = params.toString();
  return query ? path + "?" + query : path;
}
