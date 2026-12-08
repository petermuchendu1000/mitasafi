import { z } from "zod";
import { authorizeCronRequest } from "@/lib/security/cron-auth";
import { createAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 25;
const batch = z
  .object({
    processed: z.number().int().nonnegative().max(50),
    issued: z.number().int().nonnegative().max(50),
    remaining: z.boolean(),
  })
  .refine(({ processed, issued }) => issued <= processed);

function unavailable() {
  return Response.json({ success: false }, { status: 503 });
}

export async function POST(request: Request) {
  if (!authorizeCronRequest(request.headers).authorized)
    return Response.json({ success: false }, { status: 401 });
  try {
    const result = await createAdminClient()
      .rpc("issue_due_utility_invoices", { p_limit: 50 })
      .abortSignal(AbortSignal.timeout(15_000));
    const parsed = batch.safeParse(result.data);
    if (result.error || !parsed.success) return unavailable();
    return Response.json({ success: true, ...parsed.data });
  } catch {
    return unavailable();
  }
}
