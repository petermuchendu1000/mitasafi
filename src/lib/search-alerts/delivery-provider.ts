import "server-only";

import { z } from "zod";
import { MAIL_FROM, SITE_URL, SUPPORT_EMAIL } from "@/lib/site/urls";
import { sendHashbackSms } from "@/lib/sms/hashback";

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
function env(name: string) {
  return process.env[name]?.trim() ?? "";
}

function emailApiKey() {
  const apiKey = env("RESEND_API_KEY");
  return /^re_[A-Za-z0-9_-]{8,}$/.test(apiKey) ? apiKey : null;
}

function smsConfig() {
  const apiKey = env("HASHBACK_API_KEY");
  const sender = env("SMS_SENDER_ID");
  if (
    process.env.SEARCH_ALERTS_SMS_ENABLED !== "true" ||
    process.env.SMS_ENABLED !== "true" ||
    !/^[A-Za-z0-9_-]{16,256}$/.test(apiKey) ||
    // Optional: Hashback falls back to the account's default sender.
    (sender !== "" && !/^(?=.*[A-Za-z])[A-Za-z0-9_-]{1,11}$/.test(sender))
  )
    return null;
  return { apiKey, sender: sender === "" ? undefined : sender };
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
  // Stored contacts are E.164. A number that is not one is this alert's own
  // problem, not a transient fault, so it must not be retried forever.
  if (!contact.startsWith("+") || !smsNumber(contact)) return "failed";
  // The transport's four outcomes are this subsystem's four outcomes, and it
  // reports a timeout as uncertain because a queued send is already charged.
  const dispatch = await sendHashbackSms(
    { apiKey: config.apiKey, senderId: config.sender },
    contact,
    payload.text,
  );
  return dispatch.outcome;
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
    // Hashback has no idempotency key, and it charges a send when it queues
    // it, so a timeout here can follow acceptance and cannot be retried.
    return channel === "email" ? "retry" : "uncertain";
  }
}
