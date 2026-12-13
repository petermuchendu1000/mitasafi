import { z } from "zod";
import { authorizeCronRequest } from "@/lib/security/cron-auth";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const maxDuration = 45;

const batchSize = 500;
const count = z.number().int().min(0).max(batchSize);
const batchResult = z.object({
  processed: count,
  scrubbed: count,
  deleted: count,
  remaining: z.boolean(),
});

function reply(data: object, status: number) {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
}

function unavailable() {
  return reply({ success: false, code: "building_notice_retention_unavailable" }, 503);
}

export async function POST(request: Request) {
  if (!authorizeCronRequest(request.headers).authorized) {
    return reply({ success: false, code: "unauthorized" }, 401);
  }

  try {
    const { data, error } = await createAdminClient()
      .rpc("prune_building_notices", { p_limit: batchSize })
      .abortSignal(AbortSignal.timeout(35_000));
    if (error) return unavailable();

    const result = batchResult.safeParse(data);
    if (!result.success || result.data.processed !== result.data.scrubbed + result.data.deleted) {
      return unavailable();
    }
    return reply({ success: true, ...result.data }, 200);
  } catch {
    return unavailable();
  }
}
