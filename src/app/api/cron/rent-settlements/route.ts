import { z } from "zod";
import { authorizeCronRequest } from "@/lib/security/cron-auth";
import { createAdminClient } from "@/lib/supabase/admin";

const count = z.number().int().nonnegative();
const reconciliation = z.object({
  checked: count,
  matched: count,
  remaining: z.boolean(),
});
const closing = z.object({ closed: count, remaining: z.boolean() });
export const maxDuration = 35;

export async function POST(request: Request) {
  if (!authorizeCronRequest(request.headers).authorized) {
    return Response.json({ success: false }, { status: 401 });
  }
  try {
    const admin = createAdminClient();
    const entries = await admin
      .rpc("reconcile_rent_settlement_entries", { p_limit: 100 })
      .abortSignal(AbortSignal.timeout(12_000));
    const ledger = reconciliation.safeParse(entries.data);
    if (entries.error || !ledger.success)
      throw new Error("Reconciliation unavailable");

    const snapshots = await admin
      .rpc("close_rent_settlement_months", { p_limit: 25 })
      .abortSignal(AbortSignal.timeout(12_000));
    const report = closing.safeParse(snapshots.data);
    if (snapshots.error || !report.success)
      throw new Error("Snapshots unavailable");
    return Response.json({
      success: true,
      checked: ledger.data.checked,
      matched: ledger.data.matched,
      snapshotsSaved: report.data.closed,
      anotherBatchMayBeAvailable:
        ledger.data.remaining || report.data.remaining,
    });
  } catch {
    return Response.json(
      { success: false, error: "Couldn’t process rent settlements." },
      { status: 503 },
    );
  }
}
