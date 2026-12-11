"use server";

import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  parseSearchAlertAction,
  verifySearchAlertAction,
} from "@/lib/search-alerts/action-links";

export type SearchAlertActionResult =
  | "idle"
  | "confirmed"
  | "unsubscribed"
  | "invalid"
  | "unavailable";
const outcome = z.object({
  status: z.enum(["confirmed", "unsubscribed", "unavailable"]),
});

export async function applySearchAlertLink(
  token: string,
  _previous: SearchAlertActionResult,
): Promise<SearchAlertActionResult> {
  const candidate = parseSearchAlertAction(token);
  if (!candidate) return "invalid";
  try {
    const admin = createAdminClient();
    let email: string | undefined;
    if (candidate.action === "confirm-email") {
      const row = await admin
        .from("search_alerts")
        .select("email")
        .eq("id", candidate.id)
        .eq("notify_email", true)
        .maybeSingle();
      if (row.error) return "unavailable";
      if (!row.data?.email) return "invalid";
      email = row.data.email;
    }
    const verified = verifySearchAlertAction(token, email);
    if (!verified) return "invalid";
    const saved = await admin
      .rpc("apply_search_alert_action", {
        p_alert_id: verified.id,
        p_action: verified.action,
        ...(email && { p_expected_email: email }),
      })
      .abortSignal(AbortSignal.timeout(4_000));
    const result = outcome.safeParse(saved.data);
    if (saved.error || !result.success) return "unavailable";
    return result.data.status === "unavailable"
      ? "invalid"
      : result.data.status;
  } catch {
    return "unavailable";
  }
}
