import "server-only";

import { z } from "zod";

/**
 * Hashback SMS transport. https://www.hashback.co.ke/docs/sms
 *
 * Two properties of this gateway shape everything below.
 *
 * A send is charged when it is queued, and the API documents no idempotency
 * key, so a retry after a timeout can charge and deliver twice. A request
 * whose fate is unknown is reported as "uncertain" and must not be retried
 * without a human deciding that a duplicate is acceptable.
 *
 * An unusable number does not fail the request. Confirmed against the quote
 * endpoint: `{"to":"12345"}` answers HTTP 200 with `success: true`,
 * `recipients: 0` and `invalid: ["12345"]`. So a send counts as accepted only
 * when the response carries a message id, never on the success flag alone.
 */

const sendEndpoint = "https://api.hashback.co.ke/sms/send";

/**
 * Characters per billed unit. Measured against /sms/quote at lengths 1 to 505:
 * `units` is ceil(length / 168) and `per_part` reads 168 throughout. The
 * gateway's own `parts` count turns over at 160 instead, but `units` is what
 * the account is charged for.
 */
export const smsPartCharacters = 168;

/**
 * Three billed units, 504 characters. Measured: 504 is the last length that
 * costs three units and 505 costs four. An accented character or emoji
 * switches the whole message to UCS2, which fits about half as much, so this
 * is a ceiling on characters rather than a promise about cost.
 */
export const smsMaxCharacters = smsPartCharacters * 3;

const responseBytes = 16_000;

const acceptance = z.object({
  success: z.literal(true),
  id: z.string().min(1).max(200),
  status: z.enum(["queued", "sent", "delivered"]),
  units: z.number().int().min(1).max(20).optional(),
});

/**
 * Errors are documented in full only for 429. The general section promises a
 * `message` field, so both envelopes are accepted and neither is required.
 */
const refusal = z.union([
  z.object({
    error: z.object({
      code: z.union([z.string(), z.number()]).optional(),
      message: z.string().max(1_000).optional(),
    }),
  }),
  z.object({
    code: z.string().max(100).optional(),
    message: z.string().max(1_000),
  }),
]);

export type SmsDispatch =
  /** The gateway holds the message. It is charged. */
  | { outcome: "accepted"; id: string; units: number }
  /** This message will never send as written. Do not retry it. */
  | { outcome: "failed"; reason: string }
  /** Nothing was sent or charged. The same message may be sent later. */
  | { outcome: "retry"; reason: string }
  /** It may or may not have been queued. Retrying risks a duplicate charge. */
  | { outcome: "uncertain"; reason: string };

/**
 * A Kenyan mobile number as the gateway records it, or null.
 *
 * The gateway accepts `07…`, `2547…` and `+2547…`, and normalises to
 * `2547…`. This mirrors the rule the database already uses for payout
 * destinations, so one number cannot be valid on one side and not the other.
 */
export function canonicalKenyanMobile(value: string): string | null {
  const digits = value.replace(/[\s()+-]/g, "");
  if (!/^(?:254|0)?[17]\d{8}$/.test(digits)) return null;
  return `254${digits.slice(-9)}`;
}

function refusalReason(status: number, body: unknown): string {
  const parsed = refusal.safeParse(body);
  if (!parsed.success) return `http_${status}`;
  const code =
    "error" in parsed.data ? parsed.data.error.code : parsed.data.code;
  if (typeof code === "string" && /^[A-Z_]{3,60}$/.test(code)) return code;
  return `http_${status}`;
}

/** Codes and statuses that mean nothing was sent and nothing was charged. */
function classifyRefusal(status: number, reason: string): SmsDispatch {
  if (reason === "NO_RECIPIENTS" || reason === "TEMPLATE_VARS_MISSING")
    return { outcome: "failed", reason };
  if (status === 400 || status === 404) return { outcome: "failed", reason };
  // 401 key, 402 funds, 403 sender or KYC, 429 throttle, 503 top-up. Each is
  // an account problem somebody can fix, and the message is still unsent.
  if ([401, 402, 403, 429, 503].includes(status))
    return { outcome: "retry", reason };
  // 409 says the request was already recorded, and a 5xx can follow a queued
  // send, so neither can be retried safely.
  return { outcome: "uncertain", reason };
}

async function readBoundedText(
  body: ReadableStream<Uint8Array> | null,
  limit: number,
): Promise<string | null> {
  if (!body) return null;
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) return null;
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const joined = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    joined.set(chunk, at);
    at += chunk.byteLength;
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(joined);
  } catch {
    return null;
  }
}

/**
 * Hand one message to the gateway.
 *
 * Nothing here logs the recipient or the message body. The caller gets an
 * outcome and a gateway code, and that is all that may be written anywhere.
 */
export async function sendHashbackSms(
  {
    apiKey,
    senderId,
  }: {
    apiKey: string;
    senderId?: string;
  },
  to: string,
  message: string,
  fetcher = fetch,
): Promise<SmsDispatch> {
  const recipient = canonicalKenyanMobile(to);
  if (!recipient) return { outcome: "failed", reason: "unusable_number" };
  const text = message.trim();
  if (!text) return { outcome: "failed", reason: "empty_message" };
  if (text.length > smsMaxCharacters)
    return { outcome: "failed", reason: "message_too_long" };

  let response: Response;
  try {
    response = await fetcher(sendEndpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        to: recipient,
        message: text,
        ...(senderId && { sender_id: senderId }),
      }),
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(12_000),
    });
  } catch {
    // A timeout cannot prove the gateway did not accept the message.
    return { outcome: "uncertain", reason: "transport" };
  }

  const raw = await readBoundedText(response.body, responseBytes);
  let payload: unknown = null;
  if (raw) {
    try {
      payload = JSON.parse(raw);
    } catch {
      payload = null;
    }
  }

  if (!response.ok)
    return classifyRefusal(
      response.status,
      refusalReason(response.status, payload),
    );

  // The documented example answers 201 and the console widget reports 200.
  if (response.status !== 200 && response.status !== 201)
    return { outcome: "uncertain", reason: `http_${response.status}` };

  const confirmed = acceptance.safeParse(payload);
  if (!confirmed.success)
    return { outcome: "uncertain", reason: "unreadable_acknowledgement" };
  return {
    outcome: "accepted",
    id: confirmed.data.id,
    units: confirmed.data.units ?? 1,
  };
}
