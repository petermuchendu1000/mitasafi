import "server-only";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { sanitizeUUID } from "@/lib/security/sanitize";

const participant = z.enum(["owner", "resident"]);
const conversation = z.object({
  outcome: z.literal("ok"),
  participant,
  building_name: z.string().nullable(),
  unit_label: z.string().nullable(),
  can_send: z.boolean(),
  has_messages: z.boolean(),
  messages: z.array(z.object({
    id: z.string().uuid(),
    body: z.string().min(1).max(4_000),
    sender: participant,
    sent_at: z.string().datetime({ offset: true }),
  })).max(50),
  next_message_id: z.string().uuid().nullable(),
});

export type LeaseMessage = {
  id: string;
  body: string;
  sender: z.infer<typeof participant>;
  sentAt: string;
};

export type LeaseConversation = {
  participant: LeaseMessage["sender"];
  buildingName: string | null;
  unitLabel: string | null;
  canSend: boolean;
  hasMessages: boolean;
  messages: LeaseMessage[];
  nextMessageId: string | null;
};

const unavailable = { outcome: "not_available" } as const;
const failed = { outcome: "error" } as const;
const refused = z.object({ outcome: z.literal("not_available") });

export async function readLeaseConversation(
  actorId: string,
  leaseValue: string,
  options: { before?: string | null; summaryOnly?: boolean } = {},
): Promise<({ outcome: "ok" } & LeaseConversation) | typeof unavailable | typeof failed> {
  const leaseId = sanitizeUUID(leaseValue);
  if (!leaseId) return unavailable;
  const before = sanitizeUUID(options.before);

  try {
    const { data, error } = await createAdminClient()
      .rpc("read_lease_conversation", {
        p_actor: actorId,
        p_lease_id: leaseId,
        ...(before && !options.summaryOnly ? { p_before_id: before } : {}),
        ...(options.summaryOnly ? { p_summary_only: true } : {}),
      })
      .abortSignal(AbortSignal.timeout(5_000));
    if (error) return failed;
    if (refused.safeParse(data).success) return unavailable;
    const result = conversation.safeParse(data);
    if (!result.success) return failed;

    return {
      outcome: "ok",
      participant: result.data.participant,
      buildingName: result.data.building_name,
      unitLabel: result.data.unit_label,
      canSend: result.data.can_send,
      hasMessages: result.data.has_messages,
      messages: options.summaryOnly ? [] : result.data.messages.map(({ sent_at, ...message }) => ({
        ...message,
        sentAt: sent_at,
      })),
      nextMessageId: options.summaryOnly ? null : result.data.next_message_id,
    };
  } catch {
    return failed;
  }
}
