import { z } from "zod";
import { authorizeCronRequest } from "@/lib/security/cron-auth";
import { createAdminClient } from "@/lib/supabase/admin";

const batchSize = 100;
const resultSchema = z.object({
  issued: z.number().int().min(0).max(batchSize),
  scanned: z.number().int().min(0).max(batchSize),
  remaining: z.boolean(),
});

export async function POST(request: Request) {
  if (!authorizeCronRequest(request.headers).authorized) {
    return Response.json({ success: false }, { status: 401 });
  }

  try {
    const { data, error } = await createAdminClient()
      .rpc("issue_due_rent_bills", { p_limit: batchSize })
      .abortSignal(AbortSignal.timeout(12_000));
    const result = resultSchema.safeParse(data);
    if (!error && result.success) {
      return Response.json({
        success: true,
        issued: result.data.issued,
        scanned: result.data.scanned,
        anotherBatchMayBeAvailable: result.data.remaining,
      });
    }
  } catch {
    // The next run resumes from missing bills. No provider is called here.
  }
  return Response.json(
    { success: false, error: "Couldn’t issue rent bills." },
    { status: 503 },
  );
}
