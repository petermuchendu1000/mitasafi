/**
 * The categories and urgencies a repair may carry.
 *
 * A plain module, not the server action file: a "use server" module may only
 * export async functions, and importing one into a client component drags
 * next/cache in with it. Both the action and the form read these from here,
 * so the list the tenant is offered and the list the action accepts cannot
 * drift apart.
 *
 * Both lists mirror CHECK constraints on maintenance_requests. A value not
 * in them is refused by the database with error 23514, which means nothing
 * to a tenant — so they are checked before the insert as well.
 */

import { tenantHomePath } from "./account-link";

export function tenantRepairNavigation(input?: {
  tab?: unknown;
  lease?: unknown;
  repair?: unknown;
}) {
  if (input?.tab !== "repairs") return null;
  const normalizeId = (id: unknown) =>
    typeof id === "string" &&
    /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)
      ? id.toLowerCase()
      : undefined;
  return { lease: normalizeId(input.lease), repair: normalizeId(input.repair) };
}

export function tenantRepairHref(
  selection: NonNullable<ReturnType<typeof tenantRepairNavigation>>,
) {
  const query = new URLSearchParams();
  if (selection.lease) query.set("lease", selection.lease);
  query.set("tab", "repairs");
  if (selection.repair) query.set("repair", selection.repair);
  return `${tenantHomePath}?${query}${selection.repair ? `#repair-${selection.repair}` : ""}`;
}

/** maintenance_requests_category_check. */
export const REPAIR_CATEGORIES = [
  "plumbing",
  "electrical",
  "hvac",
  "appliances",
  "structural",
  "locks_security",
  "painting",
  "pest_control",
  "general",
  "other",
] as const;

/** maintenance_requests_urgency_check. */
export const REPAIR_URGENCIES = ["emergency", "high", "normal", "low"] as const;

export const CATEGORY_LABEL: Record<string, string> = {
  plumbing: "Plumbing",
  electrical: "Electrical",
  hvac: "Heating or cooling",
  appliances: "Appliances",
  structural: "Structural",
  locks_security: "Locks or security",
  painting: "Painting",
  pest_control: "Pests",
  general: "General",
  other: "Other",
};
