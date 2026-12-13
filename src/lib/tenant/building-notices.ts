import "server-only";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { sanitizeUUID } from "@/lib/security/sanitize";

const noticeRows = z.array(z.object({
  id: z.string().uuid(),
  title: z.string().nullable(),
  body: z.string().nullable(),
  published_at: z.string(),
  expires_at: z.string(),
  withdrawn_at: z.string().nullable(),
})).max(50);

const ownerList = z.object({
  outcome: z.literal("ok"),
  notices: noticeRows,
  next_notice_id: z.string().uuid().nullable(),
});
const residentList = ownerList.extend({
  building_name: z.string().nullable(),
  unit_label: z.string().nullable(),
});
const unavailable = { outcome: "not_available" } as const;
const failed = { outcome: "error" } as const;

function mapNotice(row: z.infer<typeof noticeRows>[number]) {
  return {
    id: row.id,
    title: row.title,
    body: row.body,
    publishedAt: row.published_at,
    expiresAt: row.expires_at,
    withdrawnAt: row.withdrawn_at,
  };
}

export type BuildingNotice = ReturnType<typeof mapNotice>;

function isUnavailable(data: unknown) {
  return z.object({ outcome: z.literal("not_available") }).safeParse(data).success;
}

export async function readResidentBuildingNotices(actorId: string, leaseValue: string, beforeValue?: string | null) {
  const leaseId = sanitizeUUID(leaseValue);
  if (!leaseId) return unavailable;
  const beforeId = sanitizeUUID(beforeValue);

  try {
    const { data, error } = await createAdminClient().rpc("list_building_notices_for_resident", {
      p_actor: actorId,
      p_lease_id: leaseId,
      ...(beforeId ? { p_before_id: beforeId } : {}),
    });
    if (error) return failed;
    if (isUnavailable(data)) return unavailable;

    const list = residentList.safeParse(data);
    if (!list.success) return failed;
    return {
      outcome: "ok" as const,
      buildingName: list.data.building_name,
      unitLabel: list.data.unit_label,
      notices: list.data.notices.map(mapNotice),
      nextNoticeId: list.data.next_notice_id,
    };
  } catch {
    return failed;
  }
}

export async function readOwnerBuildingNotices(actorId: string, buildingValue: string, beforeValue?: string | null) {
  const buildingId = sanitizeUUID(buildingValue);
  if (!buildingId) return unavailable;
  const beforeId = sanitizeUUID(beforeValue);

  try {
    const { data, error } = await createAdminClient().rpc("list_building_notices_for_owner", {
      p_actor: actorId,
      p_property_id: buildingId,
      ...(beforeId ? { p_before_id: beforeId } : {}),
    });
    if (error) return failed;
    if (isUnavailable(data)) return unavailable;

    const list = ownerList.safeParse(data);
    if (!list.success) return failed;
    return {
      outcome: "ok" as const,
      notices: list.data.notices.map(mapNotice),
      nextNoticeId: list.data.next_notice_id,
    };
  } catch {
    return failed;
  }
}
