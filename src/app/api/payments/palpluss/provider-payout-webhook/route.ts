import { z } from "zod";
import {
  refundEvidenceId,
  refundEvidencePhone,
  refundEvidenceReceipt,
} from "@/lib/payments/deposit-refund-evidence";
import { readPalplussWireBody, verifyPalplussWebhook } from "@/lib/payments/palpluss";
import {
  getProviderPayoutAccount,
  getProviderPayoutWebhookSecret,
} from "@/lib/payments/provider-payout-config";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";

const instant = z.string().max(32).datetime({ offset: true });
const success = z.object({
  event: z.literal("transaction.updated"),
  event_type: z.literal("transaction.success"),
  livemode: z.literal(true).optional(),
  transaction: z.object({
    id: refundEvidenceId,
    tenant_id: refundEvidenceId,
    channel_id: refundEvidenceId.nullish(),
    type: z.literal("B2C"),
    status: z.literal("SUCCESS"),
    currency: z.literal("KES"),
    amount: z.number().int().min(100).max(150_000),
    phone_number: refundEvidencePhone,
    external_reference: z.string().startsWith("PW-"),
    mpesa_receipt: refundEvidenceReceipt.refine((value) => !/\d{9}/.test(value)),
    created_at: instant,
    updated_at: instant,
    livemode: z.literal(true).optional(),
  }),
});
const recorded = z.enum(["recorded", "duplicate", "ignored", "conflict"]);

export async function POST(request: Request) {
  const account = getProviderPayoutAccount();
  const signingSecret = getProviderPayoutWebhookSecret();
  if (!account || !signingSecret) {
    return new Response(null, { status: 503 });
  }

  try {
    const raw = await readPalplussWireBody(request.body, 64_000);
    if (!raw || !verifyPalplussWebhook(raw, request.headers, signingSecret)) {
      return new Response(null, { status: 400 });
    }
    if (request.headers.get("x-palpluss-livemode")?.toLowerCase() === "false") {
      return new Response(null, { status: 204 });
    }
    const parsed = success.safeParse(
      JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw)),
    );
    if (!parsed.success) return new Response(null, { status: 204 });

    const event = parsed.data.transaction;
    const payout = refundEvidenceId.safeParse(event.external_reference.slice(3));
    if (
      !payout.success ||
      event.tenant_id !== account.merchantId ||
      (event.channel_id && event.channel_id !== account.channelId)
    ) {
      return new Response(null, { status: 204 });
    }
    const { data, error } = await createAdminClient()
      .rpc("record_provider_payout_receipt", {
        p_payout_id: payout.data,
        p_merchant_id: event.tenant_id,
        p_transaction_id: event.id,
        p_channel_id: event.channel_id ?? null,
        p_amount: event.amount,
        p_phone: event.phone_number,
        p_receipt: event.mpesa_receipt,
        p_created_at: event.created_at,
        p_occurred_at: event.updated_at,
      })
      .abortSignal(AbortSignal.timeout(4_000));
    return new Response(null, { status: !error && recorded.safeParse(data).success ? 204 : 503 });
  } catch {
    return new Response(null, { status: 503 });
  }
}
