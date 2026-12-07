import { z } from "zod";
import {
  readRentDeliveryWebhook,
  recordRentDeliveryEvidence,
  type RentDeliveryEvidence,
} from "@/lib/notifications/rent-delivery-evidence";
import { verifyRentResendWebhook } from "@/lib/notifications/rent-provider";

export const runtime = "nodejs";

const incoming = z.object({
  type: z.string().max(80),
  data: z.object({
    email_id: z.string().uuid().optional(),
    tags: z
      .object({ rent_delivery_id: z.string().uuid().optional() })
      .optional(),
    bounce: z.object({ type: z.string().max(20).optional() }).optional(),
  }),
});
const outcomes: Readonly<Record<string, RentDeliveryEvidence>> = {
  "email.sent": "accepted",
  "email.delivered": "delivered",
  "email.failed": "failed",
  "email.suppressed": "bounced",
  "email.complained": "complained",
};

export async function POST(request: Request) {
  const raw = await readRentDeliveryWebhook(request);
  if (!raw) return new Response(null, { status: 400 });
  const verified = verifyRentResendWebhook(
    raw.toString("utf8"),
    request.headers,
  );
  if (!verified) return new Response(null, { status: 400 });
  const event = incoming.safeParse(verified);
  if (!event.success) return new Response(null, { status: 400 });

  const { data, type } = event.data;
  const status =
    type === "email.bounced"
      ? data.bounce?.type === "Permanent"
        ? "bounced"
        : "failed"
      : Object.hasOwn(outcomes, type)
        ? outcomes[type]
        : undefined;
  if (!status || !data.email_id) return new Response(null, { status: 204 });

  const recorded = await recordRentDeliveryEvidence(
    "email",
    data.email_id,
    status,
    data.tags?.rent_delivery_id,
  );
  return new Response(null, { status: recorded ? 204 : 503 });
}
