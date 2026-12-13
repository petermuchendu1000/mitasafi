"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getCachedUser } from "@/lib/cache/queries";
import { sanitizeUUID } from "@/lib/security/sanitize";
import { createAdminClient } from "@/lib/supabase/admin";

const messageInput = z.object({
  requestKey: z.string().uuid(),
  body: z.string().transform((text) => text.replace(/\r\n?/g, "\n").trim()).refine((text) => (
    text.length > 0 && [...text].length <= 2_000 && !/\p{Cc}/u.test(text.replace(/[\n\t]/g, ""))
  )),
});

const writeResponse = z.object({
  outcome: z.enum(["sent", "existing", "conflict", "invalid", "not_available", "disabled"]),
  message_id: z.string().uuid().optional(),
});

type MessageResult = {
  outcome: z.infer<typeof writeResponse>["outcome"] | "error";
  messageId?: string;
};

export async function sendLeaseMessage(
  leaseValue: string,
  inputValue: z.input<typeof messageInput>,
): Promise<MessageResult> {
  const leaseId = typeof leaseValue === "string" ? sanitizeUUID(leaseValue) : null;
  const input = messageInput.safeParse(inputValue);
  if (!leaseId || !input.success) return { outcome: "invalid" };

  try {
    const { user, error: authError } = await getCachedUser();
    if (authError || !user || user.is_anonymous) return { outcome: "not_available" };

    const { data, error } = await createAdminClient()
      .rpc("send_lease_message", {
        p_actor: user.id,
        p_lease_id: leaseId,
        p_request_key: input.data.requestKey,
        p_body: input.data.body,
      })
      .abortSignal(AbortSignal.timeout(10_000));
    if (error) return { outcome: "error" };
    const result = writeResponse.safeParse(data);
    if (!result.success) return { outcome: "error" };

    const { outcome, message_id: messageId } = result.data;
    if (outcome === "sent" || outcome === "existing") {
      if (!messageId) return { outcome: "error" };
      revalidatePath(`/dashboard/rent/messages/${leaseId}`);
      revalidatePath(`/dashboard/landlord/leases/${leaseId}/messages`);
      return { outcome, messageId };
    }
    return { outcome };
  } catch {
    return { outcome: "error" };
  }
}
