"use server";

import { z } from "zod";
import { verifyListingWaitlistAction } from "@/lib/listing-waitlist/action-links";
import { createAdminClient } from "@/lib/supabase/admin";

export type WaitlistLinkState =
  | "idle"
  | "confirmed"
  | "stopped"
  | "invalid"
  | "unavailable";
const response = z.object({
  status: z.enum(["confirmed", "stopped", "unavailable"]),
});

export async function applyListingWaitlistLink(
  token: string,
  _previous: WaitlistLinkState,
): Promise<WaitlistLinkState> {
  const link = verifyListingWaitlistAction(token);
  if (!link) return "invalid";
  try {
    const result = await createAdminClient()
      .rpc("apply_listing_waitlist_link", {
        p_entry_id: link.entryId,
        p_cycle_id: link.cycleId,
        p_action: link.action === "stop" ? "unsubscribe" : "confirm",
      })
      .abortSignal(AbortSignal.timeout(4_000));
    const parsed = response.safeParse(result.data);
    if (result.error || !parsed.success) return "unavailable";
    return parsed.data.status === "unavailable"
      ? "invalid"
      : parsed.data.status;
  } catch {
    return "unavailable";
  }
}
