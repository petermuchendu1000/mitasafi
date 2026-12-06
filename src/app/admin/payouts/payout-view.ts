import type { AdminPayoutQueueRow } from "@/lib/services/admin-payouts";

export const payoutPath = "/admin/payouts";
export const payoutPageSize = 20;

export const payoutFilters = [
  { status: "open", label: "Open", empty: "No open payouts" },
  { status: "review", label: "Flagged", empty: "No flagged payouts" },
  { status: "completed", label: "Completed", empty: "No completed payouts" },
  { status: "closed", label: "Closed", empty: "No failed or cancelled payouts" },
  { status: "all", label: "All", empty: "No payout requests yet" },
] as const;

export type PayoutQueueParams = {
  status?: string | string[];
  reference?: string | string[];
  page?: string | string[];
};

export function payoutStatus(value: PayoutQueueParams["status"]) {
  return payoutFilters.find(({ status }) => status === value) ?? payoutFilters[0];
}

export function payoutHref(
  status: (typeof payoutFilters)[number]["status"],
  reference = "",
  page = 1,
  id?: string,
) {
  const query = new URLSearchParams();
  if (status !== "open") query.set("status", status);
  if (reference) query.set("reference", reference);
  if (page > 1) query.set("page", String(page));
  const path = id ? `${payoutPath}/${encodeURIComponent(id)}` : payoutPath;
  const search = query.toString();
  return search ? `${path}?${search}` : path;
}

export function payoutStatusLabel(status: AdminPayoutQueueRow["status"]) {
  switch (status) {
    case "pending": return "Requested";
    case "processing": return "Processing";
    case "completed": return "Completed";
    case "failed": return "Failed";
    case "cancelled": return "Cancelled";
    default: return "Unknown";
  }
}

export function payoutMethodLabel(method: AdminPayoutQueueRow["method"]) {
  switch (method) {
    case "mpesa": return "M-Pesa";
    case "bank_transfer": return "Bank transfer";
    default: return "Other method";
  }
}

export function formatPayoutValue(amount: number, currency: string) {
  return `${currency} ${amount.toLocaleString("en-KE", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function payoutDate(value: string) {
  return new Intl.DateTimeFormat("en-KE", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Africa/Nairobi",
  }).format(new Date(value));
}
