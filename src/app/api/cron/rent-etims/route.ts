import { z } from "zod";
import { authorizeCronRequest } from "@/lib/security/cron-auth";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  getRentEtimsConnector,
  isRentEtimsWorkerEnabled,
  processRentEtimsInvoice,
  rentEtimsClaim,
} from "@/lib/tax/rent-etims-provider";

export const runtime = "nodejs";
export const maxDuration = 35;

const claimLimit = 4;
const queueSize = 100;
const queueResult = z.object({
  queued: z.number().int().nonnegative().max(queueSize),
  remaining: z.boolean(),
});
const claims = z.array(z.unknown()).max(claimLimit);
const recorded = z.object({
  state: z.enum(["processing", "issued", "review"]),
});

function unavailable() {
  return Response.json(
    { success: false, error: "Couldn’t process rent tax invoices." },
    { status: 503 },
  );
}

export async function POST(request: Request) {
  if (!authorizeCronRequest(request.headers).authorized)
    return Response.json({ success: false }, { status: 401 });

  if (!isRentEtimsWorkerEnabled("invoices"))
    return Response.json(
      { success: false, code: "worker_disabled" },
      { status: 503 },
    );

  const connector = getRentEtimsConnector();
  if (!connector) return unavailable();

  try {
    const admin = createAdminClient();
    const queue = await admin
      .rpc("queue_rent_etims_invoices", { p_limit: queueSize })
      .abortSignal(AbortSignal.timeout(7_000));
    const queued = queueResult.safeParse(queue.data);
    if (queue.error || !queued.success) return unavailable();

    const ready = await admin
      .rpc("claim_rent_etims_invoices", { p_limit: claimLimit })
      .abortSignal(AbortSignal.timeout(7_000));
    const claimed = claims.safeParse(ready.data);
    if (ready.error || !claimed.success) return unavailable();

    const seen = new Set<string>();
    const outcomes = await Promise.allSettled(
      claimed.data.map(async (value) => {
        const parsed = rentEtimsClaim.safeParse(value);
        if (!parsed.success || seen.has(parsed.data.id)) return "unrecorded";
        const invoice = parsed.data;
        seen.add(invoice.id);
        const evidence = await processRentEtimsInvoice(connector, invoice);
        const saved = await admin
          .rpc("finish_rent_etims_invoice", {
            p_id: invoice.id,
            p_token: invoice.token,
            p_status: evidence.outcome,
            ...(evidence.outcome === "issued" && {
              p_invoice_number: evidence.invoice_number,
              p_issued_on: evidence.issued_on,
              ...(evidence.verification_code && {
                p_verification_code: evidence.verification_code,
              }),
            }),
          })
          .abortSignal(AbortSignal.timeout(5_000));
        const state = recorded.safeParse(saved.data);
        return saved.error || !state.success ? "unrecorded" : state.data.state;
      }),
    );

    const counts = { issued: 0, processing: 0, review: 0, unrecorded: 0 };
    for (const item of outcomes) {
      counts[item.status === "fulfilled" ? item.value : "unrecorded"]++;
    }
    const success = counts.unrecorded === 0;
    return Response.json(
      {
        success,
        queued: queued.data.queued,
        checked: claimed.data.length,
        ...counts,
        anotherBatchMayBeAvailable:
          queued.data.remaining || claimed.data.length === claimLimit,
      },
      { status: success ? 200 : 503 },
    );
  } catch {
    return unavailable();
  }
}
