import type { listAdminAuditEvents, readAdminAuditFilters } from "@/lib/services/admin-audit";

export const auditPath = "/admin/audit";
export type AuditFilters = ReturnType<typeof readAdminAuditFilters>["filters"];
export type AuditEvent = Awaited<ReturnType<typeof listAdminAuditEvents>>["data"][number];

export function auditHref(filters: Partial<AuditFilters> = {}) {
  const search = new URLSearchParams();
  if (filters.family && filters.family !== "all") search.set("family", filters.family);
  for (const key of ["action", "reference", "actor", "from", "to", "before"] as const) {
    const value = filters[key];
    if (value) search.set(key, value);
  }
  return search.size ? `${auditPath}?${search.toString()}` : auditPath;
}

const day = new Intl.DateTimeFormat("en-KE", {
  timeZone: "Africa/Nairobi", dateStyle: "long",
});
const time = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Africa/Nairobi", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});
const completeTime = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Africa/Nairobi", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});
const currency = new Intl.NumberFormat("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function auditDay(occurredAt: string) {
  return day.format(new Date(occurredAt));
}

export function auditTime(occurredAt: string, showSeconds = false) {
  return (showSeconds ? completeTime : time).format(new Date(occurredAt));
}

export function auditMoney(amount: number, denomination: string) {
  return `${denomination} ${currency.format(amount)}`;
}

export function auditStatus(status: string) {
  return status.replace(/_/g, " ").replace(/^[a-z]/, (letter) => letter.toUpperCase());
}

export function auditActorLabel(role: AuditEvent["actorRole"]) {
  if (role === "admin") return "Admin";
  if (role === "system") return "System";
  return "Actor unavailable";
}

export function auditRecordLink(subjectType: string | null, subjectId: string | null) {
  if (!subjectId) return null;
  const id = encodeURIComponent(subjectId);
  switch (subjectType) {
    case "booking_payment": return { href: `/admin/payments/${id}`, label: "Open payment" };
    case "provider_payout": return { href: `/admin/payouts/${id}`, label: "Open payout" };
    case "booking_dispute": return { href: `/admin/disputes/${id}`, label: "Open dispute" };
    case "provider_verification": return { href: `/admin/verifications/${id}`, label: "Open verification" };
    default: return null;
  }
}
