import { z } from "zod";
import { authorizeCronRequest } from "@/lib/security/cron-auth";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const maxDuration = 45;

const batchSize = 25;
const batchResult = z.object({
  processed: z.number().int().min(0).max(batchSize),
  generated: z.number().int().min(0).max(batchSize),
  skipped: z.number().int().min(0).max(batchSize),
  remaining: z.boolean(),
});

function reply(data: object, status: number) {
  return Response.json(data, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

function queueUnavailable() {
  return reply({ success: false, code: "weekly_laundry_unavailable" }, 503);
}

export async function POST(request: Request) {
  if (!authorizeCronRequest(request.headers).authorized) {
    return reply({ success: false, code: "unauthorized" }, 401);
  }
  if (process.env.WEEKLY_LAUNDRY_ENABLED !== "true") {
    return reply({ success: false, code: "weekly_laundry_paused" }, 503);
  }

  try {
    const { data, error } = await createAdminClient()
      .rpc("generate_due_weekly_household_laundry", { p_limit: batchSize })
      .abortSignal(AbortSignal.timeout(35_000));
    if (error) return queueUnavailable();

    const result = batchResult.safeParse(data);
    if (
      !result.success ||
      result.data.generated + result.data.skipped !== result.data.processed
    ) {
      return queueUnavailable();
    }
    return reply({ success: true, ...result.data }, 200);
  } catch {
    return queueUnavailable();
  }
}
