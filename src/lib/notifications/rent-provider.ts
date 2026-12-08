import "server-only";

import { createHmac, timingSafeEqual } from "node:crypto";
import { Resend } from "resend";
import { z } from "zod";
import { MAIL_FROM, siteUrl, SUPPORT_EMAIL } from "@/lib/site/urls";

export type RentNoticeChannel = "email" | "sms" | "whatsapp";
export type RentNoticeKind = "due_soon" | "due_today" | "overdue" | "receipt";

export interface RentNoticeDelivery {
  id: string;
  kind: RentNoticeKind;
  channel: RentNoticeChannel;
  contact: string;
  month: string;
  amount: number;
  currency: string;
  dueOn: string | null;
  attemptId: string | null;
  paymentPlan?: boolean;
}

export type RentNoticeResult =
  | { status: "accepted"; providerId: string }
  | { status: "retry" | "failed" | "unknown" | "recipient_suppressed" };

const uuid = z.string().uuid();
const email = z.string().email().max(254);
const smsRecipient = z.object({
  number: z.string(),
  messageId: z.string().nullish(),
  statusCode: z.number().int(),
});
const smsResponse = z.object({
  SMSMessageData: z.object({ Recipients: z.tuple([smsRecipient]) }),
});
const resendResponse = z.object({ id: uuid });
const resendError = z.object({ name: z.string() });
const whatsappResponse = z.object({
  messages: z.tuple([
    z.object({
      id: z
        .string()
        .max(200)
        .regex(/^wamid\.[A-Za-z0-9+/=_-]+$/),
    }),
  ]),
});

const copy: Record<RentNoticeKind, { subject: string; message: string }> = {
  due_soon: {
    subject: "Rent due soon",
    message: "Your rent is due soon. View your bill in MitaSafi.",
  },
  due_today: {
    subject: "Rent due today",
    message: "Your rent is due today. View your bill in MitaSafi.",
  },
  overdue: {
    subject: "Check your rent balance",
    message: "You have a rent balance to review in MitaSafi.",
  },
  receipt: {
    subject: "Your rent receipt is ready",
    message: "Your rent receipt is ready in MitaSafi.",
  },
};

const installmentCopy = {
  due_soon: {
    subject: "Rent installment due soon",
    message: "An installment is due soon. View your payment plan in MitaSafi.",
  },
  due_today: {
    subject: "Rent installment due today",
    message: "An installment is due today. View your payment plan in MitaSafi.",
  },
  overdue: {
    subject: "Check your rent payment plan",
    message:
      "An installment still needs your attention. View your payment plan in MitaSafi.",
  },
};

function noticeCopy(notice: RentNoticeDelivery) {
  return notice.paymentPlan && notice.kind !== "receipt"
    ? installmentCopy[notice.kind]
    : copy[notice.kind];
}

function env(name: string) {
  return process.env[name]?.trim() ?? "";
}

function resendSigningSecret() {
  const secret = env("RESEND_WEBHOOK_SECRET");
  const encoded = /^whsec_([A-Za-z0-9+/]{22,128}={0,2})$/.exec(secret)?.[1];
  if (!encoded) return null;
  const key = Buffer.from(encoded, "base64");
  const canonical = key.toString("base64");
  return key.length >= 16 &&
    (encoded === canonical || encoded === canonical.replace(/=+$/, ""))
    ? `whsec_${canonical}`
    : null;
}

function whatsappSecret(
  name: "WHATSAPP_APP_SECRET" | "WHATSAPP_WEBHOOK_VERIFY_TOKEN",
) {
  const secret = env(name);
  return /^[\x21-\x7E]{16,256}$/.test(secret) ? secret : null;
}

function portalLink() {
  try {
    const path = "/dashboard/rent/updates";
    const url = new URL(siteUrl(path));
    return url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      url.pathname === path
      ? url.href
      : null;
  } catch {
    return null;
  }
}

function emailConfig() {
  const apiKey = env("RESEND_API_KEY");
  const portal = portalLink();
  return process.env.RENT_NOTICES_EMAIL_ENABLED === "true" &&
    /^re_[A-Za-z0-9_-]+$/.test(apiKey) &&
    resendSigningSecret() &&
    portal
    ? { apiKey, portal }
    : null;
}

function smsConfig() {
  const apiKey = env("AT_API_KEY");
  const username = env("AT_USERNAME");
  const sender = env("AT_SENDER_ID");
  const portal = portalLink();
  return process.env.RENT_NOTICES_SMS_ENABLED === "true" &&
    process.env.SMS_ENABLED === "true" &&
    /^[A-Za-z0-9_-]{16,256}$/.test(apiKey) &&
    /^[A-Za-z0-9_.-]{1,50}$/.test(username) &&
    !["sandbox", "your-username"].includes(username.toLowerCase()) &&
    /^(?=.*[A-Za-z])[A-Za-z0-9_-]{1,11}$/.test(sender) &&
    portal
    ? { apiKey, username, sender, portal }
    : null;
}

function whatsappConfig() {
  const token = env("WHATSAPP_ACCESS_TOKEN");
  const phoneId = env("WHATSAPP_PHONE_NUMBER_ID");
  const version = env("WHATSAPP_GRAPH_API_VERSION");
  const language = env("WHATSAPP_TEMPLATE_LANGUAGE");
  const templates = {
    due_soon: env("WHATSAPP_RENT_DUE_SOON_TEMPLATE"),
    due_today: env("WHATSAPP_RENT_DUE_TODAY_TEMPLATE"),
    receipt: env("WHATSAPP_RENT_RECEIPT_TEMPLATE"),
  };
  return process.env.RENT_NOTICES_WHATSAPP_ENABLED === "true" &&
    /^[A-Za-z0-9._~+\/=-]{20,4096}$/.test(token) &&
    whatsappSecret("WHATSAPP_APP_SECRET") &&
    whatsappSecret("WHATSAPP_WEBHOOK_VERIFY_TOKEN") &&
    /^[1-9]\d{4,24}$/.test(phoneId) &&
    /^v[1-9]\d*\.\d+$/.test(version) &&
    /^[a-z]{2,3}(?:_[A-Z]{2})?$/.test(language) &&
    Object.values(templates).every((name) =>
      /^[a-z][a-z0-9_]{0,511}$/.test(name),
    )
    ? { token, phoneId, version, language, templates }
    : null;
}

export function enabledRentNoticeChannels(): RentNoticeChannel[] {
  const channels: RentNoticeChannel[] = [];
  if (emailConfig()) channels.push("email");
  if (smsConfig()) channels.push("sms");
  if (whatsappConfig()) channels.push("whatsapp");
  return channels;
}

function phoneNumber(input: string) {
  const number = input.trim().replace(/^\+/, "");
  return /^254[17]\d{8}$/.test(number) ? number : null;
}

async function post(
  url: string,
  headers: Record<string, string>,
  body: string | URLSearchParams,
) {
  const response = await fetch(url, {
    method: "POST",
    headers: { Accept: "application/json", ...headers },
    body,
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(8_000),
  });
  return {
    status: response.status,
    ok: response.ok,
    body: (await response.json().catch((): null => null)) as unknown,
  };
}

// A pre-send refusal can be recorded as failed. Anything ambiguous on a
// non-idempotent transport remains unknown and must never trigger an auto retry.
function rejected(status: number) {
  return [400, 401, 403, 404, 405, 413, 415, 422, 429].includes(status);
}

async function sendEmail(
  notice: RentNoticeDelivery,
): Promise<RentNoticeResult> {
  const config = emailConfig();
  const recipient = email.safeParse(notice.contact);
  if (!config || !recipient.success) return { status: "failed" };
  const { subject, message } = noticeCopy(notice);
  const result = await post(
    "https://api.resend.com/emails",
    {
      Authorization: `Bearer ${config.apiKey}`,
      "Content-Type": "application/json",
      "Idempotency-Key": `rent-notice/${notice.id}`,
    },
    JSON.stringify({
      from: MAIL_FROM.notifications,
      reply_to: SUPPORT_EMAIL,
      to: [recipient.data],
      subject,
      text: `${message}\n\n${config.portal}\n\nManage your rent updates on this page.`,
      tags: [{ name: "rent_delivery_id", value: notice.id }],
    }),
  );

  if (result.ok) {
    const sent = resendResponse.safeParse(result.body);
    return sent.success
      ? { status: "accepted", providerId: sent.data.id }
      : { status: "retry" };
  }
  const error = resendError.safeParse(result.body);
  if (result.status === 409) {
    // A different payload under this ID could mean the first request sent.
    // Never rotate the key to force a resend.
    return {
      status:
        error.data?.name === "concurrent_idempotent_requests"
          ? "retry"
          : "unknown",
    };
  }
  if ([408, 425, 429].includes(result.status) || result.status >= 500)
    return { status: "retry" };
  return { status: rejected(result.status) ? "failed" : "unknown" };
}

async function sendSms(notice: RentNoticeDelivery): Promise<RentNoticeResult> {
  const config = smsConfig();
  const recipient = phoneNumber(notice.contact);
  if (!config || !recipient) return { status: "failed" };
  const result = await post(
    "https://api.africastalking.com/version1/messaging",
    {
      apikey: config.apiKey,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    new URLSearchParams({
      username: config.username,
      from: config.sender,
      to: `+${recipient}`,
      message: `${noticeCopy(notice).message} ${config.portal}`,
      bulkSMSMode: "1",
    }),
  );

  if (!result.ok)
    return { status: rejected(result.status) ? "failed" : "unknown" };
  const entry = smsResponse.safeParse(result.body).data?.SMSMessageData
    .Recipients[0];
  if (!entry || phoneNumber(entry.number) !== recipient)
    return { status: "unknown" };
  if (entry.statusCode === 406) return { status: "recipient_suppressed" };
  if ([100, 101, 102].includes(entry.statusCode)) {
    return entry.messageId && /^[A-Za-z0-9_-]{1,200}$/.test(entry.messageId)
      ? { status: "accepted", providerId: entry.messageId }
      : { status: "unknown" };
  }
  return {
    status: [401, 402, 403, 404, 405, 407].includes(entry.statusCode)
      ? "failed"
      : "unknown",
  };
}

async function sendWhatsApp(
  notice: RentNoticeDelivery,
): Promise<RentNoticeResult> {
  const config = whatsappConfig();
  const recipient = phoneNumber(notice.contact);
  if (!config || !recipient || notice.kind === "overdue")
    return { status: "failed" };
  const result = await post(
    `https://graph.facebook.com/${config.version}/${config.phoneId}/messages`,
    {
      Authorization: `Bearer ${config.token}`,
      "Content-Type": "application/json",
    },
    JSON.stringify({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: recipient,
      type: "template",
      template: {
        name: config.templates[notice.kind],
        language: { code: config.language },
      },
      biz_opaque_callback_data: notice.id,
    }),
  );
  if (!result.ok)
    return { status: rejected(result.status) ? "failed" : "unknown" };
  const sent = whatsappResponse.safeParse(result.body);
  return sent.success
    ? { status: "accepted", providerId: sent.data.messages[0].id }
    : { status: "unknown" };
}

export async function sendRentNotice(
  notice: RentNoticeDelivery,
): Promise<RentNoticeResult> {
  if (!uuid.safeParse(notice.id).success || !Object.hasOwn(copy, notice.kind))
    return { status: "failed" };
  try {
    switch (notice.channel) {
      case "email":
        return await sendEmail(notice);
      case "sms":
        return await sendSms(notice);
      case "whatsapp":
        return await sendWhatsApp(notice);
    }
    return { status: "failed" };
  } catch {
    return { status: notice.channel === "email" ? "retry" : "unknown" };
  }
}

export function verifyRentResendWebhook(
  rawBody: string,
  headers: Headers,
): unknown {
  const webhookSecret = resendSigningSecret();
  const id = headers.get("svix-id");
  const timestamp = headers.get("svix-timestamp");
  const signature = headers.get("svix-signature");
  if (!webhookSecret || !id || !timestamp || !signature) return null;
  try {
    // Verification uses the webhook secret, without requiring a sending key.
    return new Resend("re_webhook_verification").webhooks.verify({
      payload: rawBody,
      headers: { id, timestamp, signature },
      webhookSecret,
    });
  } catch {
    return null;
  }
}

export function verifyRentWhatsAppWebhook(
  rawBody: Uint8Array,
  headers: Headers,
) {
  const secret = whatsappSecret("WHATSAPP_APP_SECRET");
  const signature = /^sha256=([a-f0-9]{64})$/i.exec(
    headers.get("x-hub-signature-256") ?? "",
  )?.[1];
  return Boolean(
    secret &&
    signature &&
    timingSafeEqual(
      createHmac("sha256", secret).update(rawBody).digest(),
      Buffer.from(signature, "hex"),
    ),
  );
}

export function rentWhatsAppChallenge(url: URL) {
  const token = whatsappSecret("WHATSAPP_WEBHOOK_VERIFY_TOKEN");
  const [mode] = url.searchParams.getAll("hub.mode");
  const [candidate] = url.searchParams.getAll("hub.verify_token");
  const [challenge] = url.searchParams.getAll("hub.challenge");
  if (
    !token ||
    !candidate ||
    mode !== "subscribe" ||
    !challenge ||
    challenge.length > 256 ||
    ["hub.mode", "hub.verify_token", "hub.challenge"].some(
      (key) => url.searchParams.getAll(key).length !== 1,
    )
  )
    return null;
  const expected = Buffer.from(token);
  const provided = Buffer.from(candidate);
  return expected.length === provided.length &&
    timingSafeEqual(expected, provided)
    ? challenge
    : null;
}
