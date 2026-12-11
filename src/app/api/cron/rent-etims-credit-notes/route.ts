import { z } from "zod";
import { authorizeCronRequest } from "@/lib/security/cron-auth";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  getRentEtimsConnector,
  isRentEtimsWorkerEnabled,
  processRentEtimsCreditNote,
  rentEtimsCreditNoteClaim,
} from "@/lib/tax/rent-etims-provider";

export const runtime = "nodejs";
export const maxDuration = 25;

const claimLimit = 4;
const claims = z.array(z.unknown()).max(claimLimit);
const recorded = z.object({
  state: z.enum(["processing", "issued", "review"]),
});

function unavailable() {
  return Response.json(
    { success: false, error: "Couldn’t process rent tax credit notes." },
    { status: 503 },
  );
}

export async function POST(request: Request) {
  if (!authorizeCronRequest(request.headers).authorized)
    return Response.json({ success: false }, { status: 401 });

  if (!isRentEtimsWorkerEnabled("credit_notes"))
    return Response.json(
      { success: false, code: "worker_disabled" },
      { status: 503 },
    );

  const connector = getRentEtimsConnector();
  if (!connector) return unavailable();

  try {
    const admin = createAdminClient();
    const batch = await admin
      .rpc("claim_rent_etims_credit_notes", { p_limit: claimLimit })
      .abortSignal(AbortSignal.timeout(7_000));
    const claimed = claims.safeParse(batch.data);
    if (batch.error || !claimed.success) return unavailable();

    const seen = new Set<string>();
    const outcomes = await Promise.allSettled(
      claimed.data.map(async (value) => {
        const parsed = rentEtimsCreditNoteClaim.safeParse(value);
        if (!parsed.success || seen.has(parsed.data.id)) return "unrecorded";
        const note = parsed.data;
        seen.add(note.id);
        const evidence = await processRentEtimsCreditNote(connector, note);
        const result = await admin
          .rpc("finish_rent_etims_credit_note", {
            p_id: note.id,
            p_token: note.token,
            p_status: evidence.outcome,
            ...(evidence.outcome === "issued" && {
              p_note_number: evidence.note_number,
              p_issued_on: evidence.issued_on,
              ...(evidence.verification_code && {
                p_verification_code: evidence.verification_code,
              }),
            }),
          })
          .abortSignal(AbortSignal.timeout(5_000));
        const state = recorded.safeParse(result.data);
        return result.error || !state.success ? "unrecorded" : state.data.state;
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
        checked: claimed.data.length,
        ...counts,
        anotherBatchMayBeAvailable: claimed.data.length === claimLimit,
      },
      { status: success ? 200 : 503 },
    );
  } catch {
    return unavailable();
  }
}
