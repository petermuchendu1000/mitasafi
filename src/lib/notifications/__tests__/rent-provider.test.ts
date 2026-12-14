/** @jest-environment node */

import { createHmac } from "node:crypto";
import {
  enabledRentNoticeChannels,
  rentWhatsAppChallenge,
  sendRentNotice,
  verifyRentResendWebhook,
  verifyRentWhatsAppWebhook,
  type RentNoticeDelivery,
} from "../rent-provider";

jest.mock("server-only", () => ({}), { virtual: true });

const originalEnv = process.env;
const deliveryId = "34735d35-8a66-4e4d-85cf-1d25250ed233";
const attemptId = "19915d02-6362-4ebd-afc2-37b3df47c745";
const emailId = "7b872223-39a8-4616-84ef-3cdf0d9c13be";
const notice: RentNoticeDelivery = {
  id: deliveryId,
  kind: "receipt",
  channel: "email",
  contact: "tenant@example.invalid",
  month: "2026-12",
  amount: 8713.25,
  currency: "KES",
  dueOn: "2026-12-05",
  attemptId,
};

beforeEach(() => {
  process.env = {
    ...originalEnv,
    RENT_NOTICES_EMAIL_ENABLED: "false",
    RENT_NOTICES_SMS_ENABLED: "false",
    RENT_NOTICES_WHATSAPP_ENABLED: "false",
    SMS_ENABLED: "false",
    RESEND_API_KEY: "re_examplefixture",
    RESEND_WEBHOOK_SECRET: `whsec_${Buffer.alloc(32, 7).toString("base64")}`,
    HASHBACK_API_KEY: "example_hashback_test_key",
    SMS_SENDER_ID: "MITASAFI",
    WHATSAPP_ACCESS_TOKEN: "fake_graph_api_example_token",
    WHATSAPP_APP_SECRET: "fixture-whatsapp-app-secret",
    WHATSAPP_WEBHOOK_VERIFY_TOKEN: "fixture-verify-token",
    WHATSAPP_PHONE_NUMBER_ID: "1234567890",
    WHATSAPP_GRAPH_API_VERSION: "v27.0",
    WHATSAPP_TEMPLATE_LANGUAGE: "en_US",
    WHATSAPP_RENT_DUE_SOON_TEMPLATE: "rent_due_soon",
    WHATSAPP_RENT_DUE_TODAY_TEMPLATE: "rent_due_today",
    WHATSAPP_RENT_RECEIPT_TEMPLATE: "rent_receipt",
  };
  jest
    .spyOn(global, "fetch")
    .mockRejectedValue(new Error("Provider fixture needed"));
});

afterEach(() => {
  process.env = originalEnv;
  jest.restoreAllMocks();
});

test("each channel requires an explicit gate and usable configuration", async () => {
  expect(enabledRentNoticeChannels()).toEqual([]);
  expect(await sendRentNotice(notice)).toEqual({ status: "failed" });
  process.env.RENT_NOTICES_EMAIL_ENABLED = "true ";
  expect(enabledRentNoticeChannels()).toEqual([]);
  process.env.RENT_NOTICES_EMAIL_ENABLED = "true";
  process.env.RENT_NOTICES_SMS_ENABLED = "true";
  process.env.RENT_NOTICES_WHATSAPP_ENABLED = "true";
  process.env.SMS_ENABLED = "true";
  expect(enabledRentNoticeChannels()).toEqual(["email", "sms", "whatsapp"]);

  process.env.RESEND_API_KEY = "your-key";
  process.env.HASHBACK_API_KEY = "too-short";
  delete process.env.WHATSAPP_RENT_RECEIPT_TEMPLATE;
  expect(enabledRentNoticeChannels()).toEqual([]);
  expect(await sendRentNotice({ ...notice, channel: "sms" })).toEqual({
    status: "failed",
  });
  expect(fetch).not.toHaveBeenCalled();
});

test("email and WhatsApp stay off until their callback credentials are usable", async () => {
  process.env.RENT_NOTICES_EMAIL_ENABLED = "true";
  process.env.RENT_NOTICES_WHATSAPP_ENABLED = "true";
  delete process.env.RESEND_WEBHOOK_SECRET;
  delete process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN;
  expect(enabledRentNoticeChannels()).toEqual([]);
  expect(await sendRentNotice(notice)).toEqual({ status: "failed" });
  expect(await sendRentNotice(whatsapp)).toEqual({ status: "failed" });

  process.env.RESEND_WEBHOOK_SECRET = "whsec_short";
  process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN = "fixture-verify-token";
  process.env.WHATSAPP_APP_SECRET = "invalid secret with spaces";
  expect(enabledRentNoticeChannels()).toEqual([]);
  expect(fetch).not.toHaveBeenCalled();
});

test("Resend uses the same ID and exact private payload for each retry", async () => {
  process.env.RENT_NOTICES_EMAIL_ENABLED = "true";
  jest
    .mocked(fetch)
    .mockResolvedValueOnce(
      Response.json(
        { name: "concurrent_idempotent_requests" },
        { status: 409 },
      ),
    )
    .mockResolvedValueOnce(Response.json({ id: emailId }));

  expect(await sendRentNotice(notice)).toEqual({ status: "retry" });
  expect(await sendRentNotice({ ...notice, amount: 9999 })).toEqual({
    status: "accepted",
    providerId: emailId,
  });
  const [first, second] = jest.mocked(fetch).mock.calls;
  expect(first[0]).toBe("https://api.resend.com/emails");
  expect(first[1]?.headers).toEqual(
    expect.objectContaining({ "Idempotency-Key": `rent-notice/${deliveryId}` }),
  );
  expect(first[1]?.body).toBe(second[1]?.body);
  expect(JSON.parse(String(first[1]?.body))).toMatchObject({
    to: [notice.contact],
    subject: "Your rent receipt is ready",
    text: expect.stringMatching(/https:\/\/[^\s]+\/dashboard\/rent\/updates\n/),
    tags: [{ name: "rent_delivery_id", value: deliveryId }],
  });
  expect(first[1]?.body).not.toEqual(expect.stringContaining(attemptId));
  expect(first[1]?.body).not.toEqual(expect.stringContaining("8713.25"));
  expect(first[1]?.body).not.toEqual(expect.stringContaining(notice.dueOn!));
});

test("an installment email points to private rent updates without sharing the amount", async () => {
  process.env.RENT_NOTICES_EMAIL_ENABLED = "true";
  jest.mocked(fetch).mockResolvedValueOnce(Response.json({ id: emailId }));

  expect(
    await sendRentNotice({
      ...notice,
      kind: "due_today",
      attemptId: null,
      paymentPlan: true,
    }),
  ).toEqual({ status: "accepted", providerId: emailId });
  const message = JSON.parse(String(jest.mocked(fetch).mock.calls[0][1]?.body));
  expect(message.subject).toBe("Rent installment due today");
  expect(message.text).toContain("/dashboard/rent/updates");
  expect(message.text).not.toContain("8713.25");
});

test.each([
  [429, "rate_limit_exceeded", "retry"],
  [503, "application_error", "retry"],
  [409, "invalid_idempotent_request", "unknown"],
  [403, "validation_error", "failed"],
  [200, "missing_email_id", "retry"],
])("Resend HTTP %i with %s is %s", async (code, name, status) => {
  process.env.RENT_NOTICES_EMAIL_ENABLED = "true";
  jest
    .mocked(fetch)
    .mockResolvedValueOnce(Response.json({ name }, { status: code }));
  expect(await sendRentNotice(notice)).toEqual({ status });
});

const sms = { ...notice, channel: "sms" as const, contact: "+254712000780" };
const smsId = "01HQ8ZK3TC4NXE4Z8R9V2W6M7B";

test.each(["queued", "sent", "delivered"])(
  "a Hashback acknowledgement with status %s is accepted",
  async (status) => {
    process.env.SMS_ENABLED = "true";
    process.env.RENT_NOTICES_SMS_ENABLED = "true";
    jest
      .mocked(fetch)
      .mockResolvedValueOnce(
        Response.json({ success: true, id: smsId, status, units: 1 }),
      );

    expect(await sendRentNotice(sms)).toEqual({
      status: "accepted",
      providerId: smsId,
    });
    const [url, options] = jest.mocked(fetch).mock.calls[0];
    expect(url).toBe("https://api.hashback.co.ke/sms/send");
    const body = JSON.parse(String(options?.body));
    expect(body).toEqual({
      to: "254712000780",
      message: expect.any(String),
      sender_id: "MITASAFI",
    });
    expect(body.message).not.toContain(sms.contact);
    expect(body.message).not.toContain("8713");
  },
);

test("a Hashback success flag without a message id is not a send", async () => {
  process.env.SMS_ENABLED = "true";
  process.env.RENT_NOTICES_SMS_ENABLED = "true";
  jest
    .mocked(fetch)
    // The gateway answers 200 with success: true for a number it drops.
    .mockResolvedValueOnce(
      Response.json({ success: true, recipients: 0, invalid: [sms.contact] }),
    )
    .mockResolvedValueOnce(
      Response.json({ error: { code: "NO_RECIPIENTS" } }, { status: 400 }),
    )
    .mockResolvedValueOnce(
      Response.json({ error: { code: "INSUFFICIENT_FUNDS" } }, { status: 402 }),
    );
  expect(await sendRentNotice(sms)).toEqual({ status: "unknown" });
  expect(await sendRentNotice(sms)).toEqual({ status: "failed" });
  expect(await sendRentNotice(sms)).toEqual({ status: "retry" });
});

const whatsapp = {
  ...notice,
  channel: "whatsapp" as const,
  contact: "254712000780",
};

test("WhatsApp sends only the configured utility template and opaque delivery ID", async () => {
  process.env.RENT_NOTICES_WHATSAPP_ENABLED = "true";
  jest.mocked(fetch).mockResolvedValueOnce(
    Response.json({
      messages: [{ id: "wamid.HBgLMTY1MDM4Nzk0MzkVAgASGBQ=" }],
    }),
  );
  expect(await sendRentNotice({ ...whatsapp, kind: "overdue" })).toEqual({
    status: "failed",
  });
  expect(fetch).not.toHaveBeenCalled();

  expect(await sendRentNotice(whatsapp)).toEqual({
    status: "accepted",
    providerId: "wamid.HBgLMTY1MDM4Nzk0MzkVAgASGBQ=",
  });
  const [url, options] = jest.mocked(fetch).mock.calls[0];
  expect(url).toBe("https://graph.facebook.com/v27.0/1234567890/messages");
  expect(JSON.parse(String(options?.body))).toEqual({
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to: whatsapp.contact,
    type: "template",
    template: { name: "rent_receipt", language: { code: "en_US" } },
    biz_opaque_callback_data: deliveryId,
  });
});

test("uncertain replies on SMS and WhatsApp stay unknown while Resend can retry", async () => {
  process.env.RENT_NOTICES_EMAIL_ENABLED = "true";
  process.env.RENT_NOTICES_SMS_ENABLED = "true";
  process.env.SMS_ENABLED = "true";
  process.env.RENT_NOTICES_WHATSAPP_ENABLED = "true";
  jest
    .mocked(fetch)
    .mockResolvedValueOnce(
      Response.json({ error: "upstream" }, { status: 502 }),
    );

  expect(await sendRentNotice(whatsapp)).toEqual({ status: "unknown" });
  expect(await sendRentNotice(sms)).toEqual({ status: "unknown" });
  expect(await sendRentNotice(notice)).toEqual({ status: "retry" });
  expect(fetch).toHaveBeenCalledTimes(3);
});

test("Resend rejects tampered payloads and verifies signed deliveries without a sending key", () => {
  delete process.env.RESEND_API_KEY;
  const secret = Buffer.alloc(32, 7);
  process.env.RESEND_WEBHOOK_SECRET = `whsec_${secret.toString("base64")}`;
  const payload = JSON.stringify({
    type: "email.delivered",
    data: { email_id: emailId },
  });
  const id = "msg_fixture_12345";
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = createHmac("sha256", secret)
    .update(`${id}.${timestamp}.${payload}`)
    .digest("base64");
  const headers = new Headers({
    "svix-id": id,
    "svix-timestamp": timestamp,
    "svix-signature": `v1,${signature}`,
  });
  expect(verifyRentResendWebhook(payload, headers)).toEqual(
    JSON.parse(payload),
  );
  process.env.RESEND_WEBHOOK_SECRET = `whsec_${secret.toString("base64").replace(/=+$/, "")}`;
  expect(verifyRentResendWebhook(payload, headers)).toEqual(
    JSON.parse(payload),
  );
  expect(
    verifyRentResendWebhook(payload.replace("delivered", "failed"), headers),
  ).toBeNull();
  expect(verifyRentResendWebhook(payload, new Headers())).toBeNull();
});

test("WhatsApp verifies exact bytes and validates one endpoint challenge", () => {
  const secret = "fixture-whatsapp-app-secret";
  process.env.WHATSAPP_APP_SECRET = secret;
  process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN = "fixture-verify-token";
  const bytes = Buffer.from('{ "notice": "MitaSafi ✓" }');
  const signature = createHmac("sha256", secret).update(bytes).digest("hex");
  const headers = new Headers({ "x-hub-signature-256": `sha256=${signature}` });
  expect(verifyRentWhatsAppWebhook(bytes, headers)).toBe(true);
  expect(
    verifyRentWhatsAppWebhook(
      Buffer.concat([bytes, Buffer.from("\n")]),
      headers,
    ),
  ).toBe(false);
  expect(verifyRentWhatsAppWebhook(bytes, new Headers())).toBe(false);

  const request = new URL(
    "https://example.invalid/callback?hub.mode=subscribe&hub.challenge=abc&hub.verify_token=fixture-verify-token",
  );
  expect(rentWhatsAppChallenge(request)).toBe("abc");
  request.searchParams.append("hub.verify_token", "fixture-verify-token");
  expect(rentWhatsAppChallenge(request)).toBeNull();
  request.searchParams.set("hub.verify_token", "unknown");
  expect(rentWhatsAppChallenge(request)).toBeNull();
});
