import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";

const maxWebhookBytes = 64_000;

export async function readRentDeliveryWebhook(request: Request) {
  if (!request.body) return null;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return Buffer.concat(chunks, length);
      length += value.length;
      if (length > maxWebhookBytes) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

export type RentDeliveryEvidence =
  | "accepted"
  | "delivered"
  | "failed"
  | "bounced"
  | "complained";

export async function stopWhatsAppRentNotices({
  sender,
  receivedAt,
}: {
  sender: string;
  receivedAt: string;
}) {
  try {
    const { error } = await createAdminClient()
      .rpc("stop_rent_notice_whatsapp", {
        p_phone: sender,
        p_received_at: receivedAt,
      })
      .abortSignal(AbortSignal.timeout(5_000));
    return !error;
  } catch {
    return false;
  }
}

export async function recordRentDeliveryEvidence(
  channel: "email" | "whatsapp",
  providerId: string,
  status: RentDeliveryEvidence,
  deliveryId?: string,
) {
  try {
    const { error } = await createAdminClient()
      .rpc("apply_rent_notice_receipt", {
        p_channel: channel,
        p_provider_id: providerId,
        p_status: status,
        ...(deliveryId && { p_delivery_id: deliveryId }),
      })
      .abortSignal(AbortSignal.timeout(5_000));
    return !error;
  } catch {
    return false;
  }
}
