"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { sanitizeUUID } from "@/lib/security/sanitize";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

const publishInput = z.object({
  requestKey: z.string().uuid(),
  title: z.string().trim().refine((value) => value.length > 0 && [...value].length <= 80 && !/\p{Cc}/u.test(value)),
  body: z.string().transform((value) => value.replace(/\r\n?/g, "\n").trim()).refine((value) => (
    value.length > 0 && [...value].length <= 1_000 && !/\p{Cc}/u.test(value.replace(/[\n\t]/g, ""))
  )),
});

const writeOutcome = z.object({
  outcome: z.enum(["published", "existing", "withdrawn", "conflict", "invalid", "not_available"]),
  notice_id: z.string().uuid().optional(),
});

type NoticeResult = {
  outcome: z.infer<typeof writeOutcome>["outcome"] | "error";
  noticeId?: string;
};

function noticeResult(data: unknown, buildingId: string): NoticeResult {
  const result = writeOutcome.safeParse(data);
  if (!result.success) return { outcome: "error" };
  const { outcome, notice_id: noticeId } = result.data;
  if (outcome === "published" || outcome === "existing" || outcome === "withdrawn") {
    if (!noticeId) return { outcome: "error" };
    revalidatePath(`/dashboard/landlord/buildings/${buildingId}/notices`);
  }
  return { outcome, ...(noticeId ? { noticeId } : {}) };
}

export async function publishBuildingNotice(
  buildingValue: string,
  inputValue: z.input<typeof publishInput>,
): Promise<NoticeResult> {
  const buildingId = typeof buildingValue === "string" ? sanitizeUUID(buildingValue) : null;
  const input = publishInput.safeParse(inputValue);
  if (!buildingId || !input.success) return { outcome: "invalid" };

  try {
    const session = await createClient();
    const { data: { user } } = await session.auth.getUser();
    if (!user) return { outcome: "not_available" };

    const { data, error } = await createAdminClient().rpc("publish_building_notice", {
      p_actor: user.id,
      p_property_id: buildingId,
      p_request_key: input.data.requestKey,
      p_title: input.data.title,
      p_body: input.data.body,
    });
    return error ? { outcome: "error" } : noticeResult(data, buildingId);
  } catch {
    return { outcome: "error" };
  }
}

export async function withdrawBuildingNotice(buildingValue: string, noticeValue: string): Promise<NoticeResult> {
  const buildingId = typeof buildingValue === "string" ? sanitizeUUID(buildingValue) : null;
  const noticeId = typeof noticeValue === "string" ? sanitizeUUID(noticeValue) : null;
  if (!buildingId || !noticeId) return { outcome: "invalid" };

  try {
    const session = await createClient();
    const { data: { user } } = await session.auth.getUser();
    if (!user) return { outcome: "not_available" };

    const { data, error } = await createAdminClient().rpc("withdraw_building_notice", {
      p_actor: user.id,
      p_property_id: buildingId,
      p_notice_id: noticeId,
    });
    return error ? { outcome: "error" } : noticeResult(data, buildingId);
  } catch {
    return { outcome: "error" };
  }
}
