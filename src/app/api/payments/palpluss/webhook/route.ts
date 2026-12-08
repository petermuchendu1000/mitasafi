import { z } from "zod";
import {
  getPalplussCollectionConfig,
  isPalplussCollectionReference,
  parsePalplussTransaction,
  readPalplussWireBody,
  verifyPalplussWebhook,
} from "@/lib/payments/palpluss";
import { after } from "next/server";
import {
  processPalplussDelivery,
  savePalplussDelivery,
} from "@/lib/payments/palpluss-deliveries";

export const runtime = "nodejs";

const event = z.object({
  event: z.string(),
  event_type: z.string(),
  livemode: z.boolean().optional(),
  transaction: z.unknown().optional(),
});

export async function POST(request: Request) {
  const config = getPalplussCollectionConfig();
  if (!config) return new Response(null, { status: 503 });
  const raw = await readPalplussWireBody(request.body, 64_000);
  if (
    !raw ||
    !verifyPalplussWebhook(raw, request.headers, config.webhookSecret)
  )
    return new Response(null, { status: 400 });
  try {
    const payload = event.safeParse(JSON.parse(raw.toString("utf8")));
    if (!payload.success) return new Response(null, { status: 400 });
    if (
      payload.data.event === "webhook.test" &&
      payload.data.event_type === "webhook.test"
    )
      return new Response(null, { status: 204 });
    if (
      payload.data.event !== "transaction.updated" ||
      !payload.data.event_type.startsWith("transaction.")
    )
      return new Response(null, { status: 204 });
    const transactionMode = z
      .object({ livemode: z.boolean().optional() })
      .safeParse(payload.data.transaction);
    const simulated =
      payload.data.livemode === false ||
      transactionMode.data?.livemode === false ||
      request.headers.get("x-palpluss-livemode") === "false";
    if (
      (config.mode === "live" && simulated) ||
      (config.mode === "test" && !simulated)
    )
      return new Response(null, { status: 204 });
    const signed = parsePalplussTransaction(payload.data.transaction);
    if (!signed?.reference || !isPalplussCollectionReference(signed.reference))
      return new Response(null, { status: 204 });

    const id = request.headers.get("webhook-id")!;
    if (!(await savePalplussDelivery(id, signed)))
      return new Response(null, { status: 503 });
    after(async () => {
      try {
        await processPalplussDelivery(config, id, signed);
      } catch {
        /* The worker retries from stored evidence. */
      }
    });
    return new Response(null, { status: 204 });
  } catch {
    // The provider retries a delivery that could not reach the ledger.
    return new Response(null, { status: 503 });
  }
}
