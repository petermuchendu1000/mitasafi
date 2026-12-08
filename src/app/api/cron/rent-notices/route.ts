import { z } from "zod";
import {
  enabledRentNoticeChannels,
  sendRentNotice,
} from "@/lib/notifications/rent-provider";
import { authorizeCronRequest } from "@/lib/security/cron-auth";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const maxDuration = 60;

const queueSize = 100;
const deliverySize = 12;
const concurrency = 4;
const queued = z.object({
  notices_queued: z.number().int().nonnegative(),
  deliveries_queued: z.number().int().nonnegative(),
  remaining: z.boolean(),
});
const claim = z.object({
  id: z.string().uuid(),
  claim_token: z.string().uuid(),
  kind: z.enum(["due_soon", "due_today", "overdue", "receipt"]),
  channel: z.enum(["email", "sms", "whatsapp"]),
  contact: z.string().min(1).max(320),
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  amount: z.number().finite().nonnegative(),
  currency: z.string().regex(/^[A-Z]{3}$/),
  due_on: z.string().date().nullable(),
  attempt_id: z.string().uuid().nullable(),
  payment_plan: z.boolean().optional(),
});
const claims = z.array(claim).max(deliverySize);
const recorded = z.object({
  status: z.enum([
    "accepted",
    "delivered",
    "retry",
    "failed",
    "unknown",
    "bounced",
    "complained",
    "suppressed",
  ]),
});

function errorResponse() {
  return Response.json(
    { success: false, error: "Couldn’t process rent updates." },
    { status: 503 },
  );
}

export async function POST(request: Request) {
  if (!authorizeCronRequest(request.headers).authorized) {
    return Response.json({ success: false }, { status: 401 });
  }

  try {
    const admin = createAdminClient();
    const queue = await admin
      .rpc("queue_rent_notices", { p_limit: queueSize })
      .abortSignal(AbortSignal.timeout(10_000));
    const batch = queued.safeParse(queue.data);
    if (queue.error || !batch.success) return errorResponse();

    const channels = enabledRentNoticeChannels();
    const reserved = await admin
      .rpc("claim_rent_notice_deliveries", {
        p_limit: deliverySize,
        p_channels: channels,
      })
      .abortSignal(AbortSignal.timeout(8_000));
    const parsed = claims.safeParse(reserved.data);
    if (reserved.error || !parsed.success) return errorResponse();

    const outcomes = {
      accepted: 0,
      delivered: 0,
      retry: 0,
      failed: 0,
      unknown: 0,
      bounced: 0,
      complained: 0,
      suppressed: 0,
      unrecorded: 0,
    };
    for (let offset = 0; offset < parsed.data.length; offset += concurrency) {
      await Promise.all(
        parsed.data.slice(offset, offset + concurrency).map(async (notice) => {
          try {
            const result = channels.includes(notice.channel)
              ? await sendRentNotice({
                  id: notice.id,
                  kind: notice.kind,
                  channel: notice.channel,
                  contact: notice.contact,
                  month: notice.month,
                  amount: notice.amount,
                  currency: notice.currency,
                  dueOn: notice.due_on,
                  attemptId: notice.attempt_id,
                  ...(notice.payment_plan && { paymentPlan: true }),
                })
              : { status: "failed" as const };
            const outcome = await admin
              .rpc("finish_rent_notice_delivery", {
                p_delivery_id: notice.id,
                p_claim_token: notice.claim_token,
                p_outcome: result.status,
                ...("providerId" in result &&
                  result.providerId && { p_provider_id: result.providerId }),
              })
              .abortSignal(AbortSignal.timeout(5_000));
            const saved = recorded.safeParse(outcome.data);
            if (outcome.error || !saved.success) outcomes.unrecorded++;
            else outcomes[saved.data.status]++;
          } catch {
            // An interrupted claim goes through channel-specific recovery.
            outcomes.unrecorded++;
          }
        }),
      );
    }

    return Response.json(
      {
        success: outcomes.unrecorded === 0,
        noticesQueued: batch.data.notices_queued,
        externalQueued: batch.data.deliveries_queued,
        externalClaimed: parsed.data.length,
        outcomes,
        anotherBatchMayBeAvailable:
          batch.data.remaining || parsed.data.length === deliverySize,
      },
      { status: outcomes.unrecorded ? 503 : 200 },
    );
  } catch {
    return errorResponse();
  }
}
