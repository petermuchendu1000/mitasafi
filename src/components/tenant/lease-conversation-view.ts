import { sanitizeUUID } from "@/lib/security/sanitize";

export function parseLeaseConversationCursor(
  value?: string | string[],
): string | null {
  return typeof value === "string" ? sanitizeUUID(value) : null;
}

export function leaseConversationHref(path: string, before?: string | null) {
  const cursor = before ? parseLeaseConversationCursor(before) : null;
  return cursor ? `${path}?before=${cursor}` : path;
}

export function ownerLeaseConversationPath(leaseId: string) {
  return `/dashboard/landlord/leases/${leaseId}/messages`;
}
