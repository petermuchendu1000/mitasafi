import {
  parseAdminPaymentPage,
  parseAdminPaymentReference,
  type AdminPaymentQueueFilters,
} from "@/lib/services/admin-payments";

export const paymentQueuePath = "/admin/payments";
export const paymentQueuePageSize = 20;

export type PaymentQueueParams = {
  status?: string | string[];
  reference?: string | string[];
  page?: string | string[];
};

type QueueView = Omit<AdminPaymentQueueFilters, "pageSize">;

export const paymentQueueStatuses = [
  {
    status: "needs-review",
    label: "Needs review",
    empty: "No payments need review",
  },
  {
    status: "pending",
    label: "Awaiting confirmation",
    empty: "No payments awaiting confirmation",
  },
  {
    status: "mismatch",
    label: "Amount mismatch",
    empty: "No payments with an amount mismatch",
  },
  {
    status: "stale",
    label: "Stale attempts",
    empty: "No stale payment attempts",
  },
  {
    status: "booking-sync",
    label: "Booking sync",
    empty: "No bookings need payment updates",
  },
  { status: "reviewed", label: "Reviewed", empty: "No payments reviewed yet" },
  { status: "all", label: "All", empty: "No booking payments yet" },
] as const satisfies ReadonlyArray<{
  status: QueueView["status"];
  label: string;
  empty: string;
}>;

export function readPaymentQueueView(params: PaymentQueueParams): QueueView {
  return {
    status:
      paymentQueueStatuses.find(({ status }) => status === params.status)
        ?.status ?? "needs-review",
    reference: parseAdminPaymentReference(params.reference),
    page: parseAdminPaymentPage(params.page),
  };
}

export function paymentQueueHref(view: QueueView, paymentId?: string): string {
  const params = new URLSearchParams();
  if (view.status !== "needs-review") params.set("status", view.status);
  if (view.reference) params.set("reference", view.reference);
  if (view.page > 1) params.set("page", String(view.page));
  const path = paymentId
    ? paymentQueuePath + "/" + encodeURIComponent(paymentId)
    : paymentQueuePath;
  const query = params.toString();
  return query ? path + "?" + query : path;
}
