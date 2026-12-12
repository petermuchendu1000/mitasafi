import "server-only";

import { z } from "zod";
import { getCachedUser } from "@/lib/cache/queries";
import { createAdminClient } from "@/lib/supabase/admin";
import { repairPhotoLimit, type RepairPhotoList } from "./photos";

export const repairPhotoUuid = z
  .string()
  .uuid()
  .transform((id) => id.toLowerCase());

const listResult = z.discriminatedUnion("status", [
  z.object({ status: z.literal("not_eligible") }),
  z.object({
    status: z.literal("ok"),
    can_attach: z.boolean(),
    slots_remaining: z.number().int().min(0).max(repairPhotoLimit),
    photos: z
      .array(
        z.object({
          id: repairPhotoUuid,
          width: z.number().int().min(1).max(1280),
          height: z.number().int().min(1).max(1280),
          created_at: z.string().datetime({ offset: true }),
          can_remove: z.boolean(),
        }),
      )
      .max(repairPhotoLimit),
  }),
]);

export const privateRepairPhotoHeaders = {
  "Cache-Control": "private, no-store",
  "Cross-Origin-Resource-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex, nofollow",
};

export function repairPhotoReply(data: object, status = 200) {
  return Response.json(data, { status, headers: privateRepairPhotoHeaders });
}

export function repairPhotoMissing() {
  return repairPhotoReply({ error: "Repair photos are unavailable." }, 404);
}

export function repairPhotoUnavailable() {
  return repairPhotoReply(
    { error: "Repair photos couldn’t load right now. Try again." },
    503,
  );
}

export async function repairPhotoActor() {
  const { user } = await getCachedUser();
  return user ? (repairPhotoUuid.safeParse(user.id).data ?? null) : null;
}

export async function listAuthorizedRepairPhotos(
  actorId: string,
  requestId: string,
): Promise<RepairPhotoList | null> {
  const { data, error } = await createAdminClient().rpc("list_repair_photos", {
    p_actor_id: actorId,
    p_request_id: requestId,
  });
  if (error) throw error;
  const result = listResult.parse(data);
  if (result.status === "not_eligible") return null;
  return {
    canAttach: result.can_attach,
    slotsRemaining: result.slots_remaining,
    photos: result.photos.map((photo) => ({
      id: photo.id,
      width: photo.width,
      height: photo.height,
      createdAt: photo.created_at,
      canRemove: photo.can_remove,
    })),
  };
}
