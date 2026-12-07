import { ERASURE_SLA_HOURS, ERASURE_WARN_HOURS } from "@/lib/erasure/queue";

export const privacyPath = "/admin/privacy";

export function privacyCaseHref(id: string) {
  return `${privacyPath}/${encodeURIComponent(id)}`;
}

export function privacyQueueHref(
  status: "pending" | "completed",
  after?: string,
) {
  const params = new URLSearchParams();
  if (status === "completed") params.set("status", status);
  if (after) params.set("after", after);
  return params.size ? `${privacyPath}?${params}` : privacyPath;
}

export function privacyReference(id: string) {
  return `PR-${id}`;
}

export function shortPrivacyReference(id: string) {
  return `PR-${id.slice(0, 8)}…${id.slice(-4)}`;
}

const hour = 3_600_000;
const dateFormat = new Intl.DateTimeFormat("en-KE", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Africa/Nairobi",
});

export function privacyDate(value: string) {
  return `${dateFormat.format(new Date(value))} EAT`;
}

export function requestDeadline(requestedAt: string) {
  return new Date(
    Date.parse(requestedAt) + ERASURE_SLA_HOURS * hour,
  ).toISOString();
}

export function privacyStage(
  request: { requested_at: string | null; erased_at: string | null },
  now: number,
) {
  if (request.erased_at) return { label: "Completed", tone: "done" } as const;
  if (!request.requested_at)
    return { label: "Check request date", tone: "attention" } as const;
  const elapsed = now - Date.parse(request.requested_at);
  if (elapsed >= ERASURE_SLA_HOURS * hour)
    return { label: "Overdue", tone: "attention" } as const;
  if (elapsed >= ERASURE_WARN_HOURS * hour)
    return { label: "Due soon", tone: "soon" } as const;
  return { label: "Pending", tone: "neutral" } as const;
}
