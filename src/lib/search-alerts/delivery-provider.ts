import "server-only";

import { z } from "zod";
import { MAIL_FROM, SITE_URL, SUPPORT_EMAIL } from "@/lib/site/urls";

export type SearchAlertChannel = "email" | "sms";
export type SearchAlertDeliveryOutcome =
  | "accepted"
  | "retry"
  | "failed"
  | "uncertain";
export interface SearchAlertDeliveryPayload {
  listings: string[];
  text: string;
  unsubscribe_url: string;
}

const email = z.string().email().max(254);
const emailReceipt = z.object({ id: z.string().uuid() });
const emailConflict = z.object({ name: z.string() });
const smsReceipt = z.object({
  SMSMessageData: z.object({
    Recipients: z.tuple([
      z.object({
        number: z.string(),
        statusCode: z.number().int(),
        messageId: z.string().nullish(),
      }),
    ]),
  }),
});

function env(name: string) {
  return process.env[name]?.trim() ?? "";
}

function emailApiKey() {
  const apiKey = env("RESEND_API_KEY");
  return /^re_[A-Za-z0-9_-]{8,}$/.test(apiKey) ? apiKey : null;
}

function smsConfig() {
  const apiKey = env("AT_API_KEY");
  const username = env("AT_USERNAME");
  const sender = env("AT_SENDER_ID");
  if (
    process.env.SEARCH_ALERTS_SMS_ENABLED !== "true" ||
    process.env.SMS_ENABLED !== "true" ||
    !/^[A-Za-z0-9_-]{16,256}$/.test(apiKey) ||
    !/^[A-Za-z0-9_.-]{1,50}$/.test(username) ||
    ["sandbox", "your-username"].includes(username.toLowerCase()) ||
    !/^(?=.*[A-Za-z])[A-Za-z0-9_-]{1,11}$/.test(sender)
  )
    return null;
  return { apiKey, username, sender };
}

export function searchAlertEmailConfigured() {
  return Boolean(emailApiKey());
}

export function searchAlertSmsConfigured() {
  return Boolean(smsConfig());
}

function isSafeUnsubscribeUrl(value: string) {
  try {
    const destination = new URL(value);
    const site = new URL(SITE_URL);
    return (
      destination.protocol === "https:" &&
      destination.origin === site.origin &&
      !destination.username &&
      !destination.password &&
      !destination.hash
    );
  } catch {
    return false;
  }
}

function smsNumber(value: string) {
  const digits = value.replace(/^\+/, "");
  return /^254[17]\d{8}$/.test(digits) ? `+${digits}` : null;
}

async function post(
  url: string,
  headers: Record<string, string>,
  body: string | URLSearchParams,
) {
  const response = await fetch(url, {
    method: "POST",
    body,
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(5_000),
    headers: { Accept: "application/json", ...headers },
  });
  return {
    status: response.status,
    ok: response.ok,
    body: (await response.json().catch(() => null)) as unknown,
  };
}

async function sendEmail(
  id: string,
  contact: string,
  payload: SearchAlertDeliveryPayload,
): Promise<SearchAlertDeliveryOutcome> {
  const apiKey = emailApiKey();
  if (!apiKey) return "retry";
  const recipient = email.safeParse(contact);
  if (!recipient.success) return "failed";
  const result = await post(
    "https://api.resend.com/emails",
    {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      "Idempotency-Key": `search-alert/${id}`,
    },
    JSON.stringify({
      from: MAIL_FROM.alerts,
      to: [recipient.data],
      reply_to: SUPPORT_EMAIL,
      subject: "New rentals match your MitaSafi search",
      text: payload.text,
      headers: { "List-Unsubscribe": `<${payload.unsubscribe_url}>` },
    }),
  );
  if (result.ok)
    return emailReceipt.safeParse(result.body).success ? "accepted" : "retry";
  if (result.status === 409) {
    return emailConflict.safeParse(result.body).data?.name ===
      "concurrent_idempotent_requests"
      ? "retry"
      : "uncertain";
  }
  if ([401, 403, 408, 425, 429].includes(result.status) || result.status >= 500)
    return "retry";
  return "failed";
}

async function sendSms(
  contact: string,
  payload: SearchAlertDeliveryPayload,
): Promise<SearchAlertDeliveryOutcome> {
  const config = smsConfig();
  if (!config) return "retry";
  const recipient = smsNumber(contact);
  if (!recipient || !contact.startsWith("+")) return "failed";
  const result = await post(
    "https://api.africastalking.com/version1/messaging",
    {
      apikey: config.apiKey,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    new URLSearchParams({
      username: config.username,
      from: config.sender,
      to: recipient,
      message: payload.text,
      bulkSMSMode: "1",
    }),
  );
  if (!result.ok) {
    if ([401, 403, 429].includes(result.status)) return "retry";
    if ([400, 404, 405, 413, 415, 422].includes(result.status)) return "failed";
    return "uncertain";
  }
  const entry = smsReceipt.safeParse(result.body).data?.SMSMessageData
    .Recipients[0];
  if (!entry || smsNumber(entry.number) !== recipient) return "uncertain";
  if ([100, 101, 102].includes(entry.statusCode)) {
    return /^[A-Za-z0-9_-]{1,200}$/.test(entry.messageId ?? "")
      ? "accepted"
      : "uncertain";
  }
  if ([402, 403, 404, 406, 407, 502].includes(entry.statusCode))
    return "failed";
  if (entry.statusCode === 405) return "retry";
  return "uncertain";
}

export async function sendSearchAlertDigest(
  id: string,
  channel: SearchAlertChannel,
  contact: string,
  payload: SearchAlertDeliveryPayload,
): Promise<SearchAlertDeliveryOutcome> {
  if (!isSafeUnsubscribeUrl(payload.unsubscribe_url)) return "failed";
  try {
    return channel === "email"
      ? await sendEmail(id, contact, payload)
      : await sendSms(contact, payload);
  } catch {
    // Resend deduplicates this immutable payload with the same durable job ID.
    // Africa’s Talking has no equivalent. A timeout can follow acceptance.
    return channel === "email" ? "retry" : "uncertain";
  }
}
