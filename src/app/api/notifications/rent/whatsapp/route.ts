import { z } from "zod";
import {
  readRentDeliveryWebhook,
  recordRentDeliveryEvidence,
  stopWhatsAppRentNotices,
} from "@/lib/notifications/rent-delivery-evidence";
import {
  rentWhatsAppChallenge,
  verifyRentWhatsAppWebhook,
} from "@/lib/notifications/rent-provider";

export const runtime = "nodejs";
export const maxDuration = 60;

const event = z.object({
  object: z.literal("whatsapp_business_account"),
  entry: z
    .array(
      z.object({
        changes: z
          .array(
            z.object({
              field: z.string(),
              value: z.object({
                metadata: z.object({ phone_number_id: z.string() }).optional(),
                statuses: z
                  .array(
                    z.object({
                      id: z
                        .string()
                        .max(200)
                        .regex(/^wamid\.[A-Za-z0-9_+=/-]+$/),
                      status: z.string().max(30),
                      biz_opaque_callback_data: z.string().max(512).optional(),
                    }),
                  )
                  .max(100)
                  .optional(),
                messages: z
                  .array(
                    z.object({
                      from: z.string().max(30),
                      type: z.string().max(30),
                      timestamp: z
                        .string()
                        .regex(/^\d{10}$/)
                        .optional(),
                      text: z.object({ body: z.string().max(4096) }).optional(),
                    }),
                  )
                  .max(100)
                  .optional(),
              }),
            }),
          )
          .max(30),
      }),
    )
    .max(30),
});

const uuid = z.string().uuid();
const statuses = {
  sent: "accepted",
  delivered: "delivered",
  read: "delivered",
  failed: "failed",
} as const;
const optOut = /^(?:stop|stop all|unsubscribe|opt out|acha|sitisha)[.!…]*$/i;

export function GET(request: Request) {
  const challenge = rentWhatsAppChallenge(new URL(request.url));
  return typeof challenge === "string"
    ? new Response(challenge, {
        headers: { "Content-Type": "text/plain; charset=utf-8" },
      })
    : new Response(null, { status: 403 });
}

export async function POST(request: Request) {
  const raw = await readRentDeliveryWebhook(request);
  if (!raw || !verifyRentWhatsAppWebhook(raw, request.headers)) {
    return new Response(null, { status: 400 });
  }

  try {
    const parsed = event.safeParse(JSON.parse(raw.toString("utf8")));
    if (!parsed.success) return new Response(null, { status: 400 });
    const expectedNumber = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim();
    if (!expectedNumber) return new Response(null, { status: 503 });
    const values = parsed.data.entry.flatMap(({ changes }) =>
      changes
        .filter(
          ({ field, value }) =>
            field === "messages" &&
            value.metadata?.phone_number_id === expectedNumber,
        )
        .map(({ value }) => value),
    );
    const received = values.flatMap(({ statuses }) => statuses ?? []);
    const stops = new Map<string, string>();
    for (const { from, type, text, timestamp } of values.flatMap(
      ({ messages }) => messages ?? [],
    )) {
      if (
        type !== "text" ||
        !timestamp ||
        !/^254[17][0-9]{8}$/.test(from) ||
        !optOut.test(text?.body.trim() ?? "")
      )
        continue;
      const previous = stops.get(from);
      if (!previous || timestamp > previous) stops.set(from, timestamp);
    }
    const contacts = [...stops].map(([sender, timestamp]) => ({
      sender,
      receivedAt: new Date(Number(timestamp) * 1000).toISOString(),
    }));
    if (received.length + contacts.length > 100)
      return new Response(null, { status: 400 });

    for (let offset = 0; offset < contacts.length; offset += 12) {
      const saved = await Promise.all(
        contacts.slice(offset, offset + 12).map(stopWhatsAppRentNotices),
      );
      if (saved.some((item) => !item))
        return new Response(null, { status: 503 });
    }

    const messages = new Map<string, typeof received>();
    for (const item of received) {
      if (!Object.hasOwn(statuses, item.status)) continue;
      const history = messages.get(item.id) ?? [];
      history.push(item);
      messages.set(item.id, history);
    }
    const threads = [...messages.values()];
    for (let offset = 0; offset < threads.length; offset += 12) {
      const result = await Promise.all(
        threads.slice(offset, offset + 12).map(async (history) => {
          for (const { id, status, biz_opaque_callback_data } of history) {
            const correlation = uuid.safeParse(biz_opaque_callback_data);
            const saved = await recordRentDeliveryEvidence(
              "whatsapp",
              id,
              statuses[status as keyof typeof statuses],
              correlation.success ? correlation.data : undefined,
            );
            if (!saved) return false;
          }
          return true;
        }),
      );
      if (result.some((item) => !item))
        return new Response(null, { status: 503 });
    }
    return new Response(null, { status: 204 });
  } catch {
    return new Response(null, { status: 400 });
  }
}
