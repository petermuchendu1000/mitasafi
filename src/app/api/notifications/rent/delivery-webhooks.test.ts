/** @jest-environment node */

import { createHmac } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { POST as resend } from "./resend/route";
import { GET as challenge, POST as whatsapp } from "./whatsapp/route";

jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));

const emailId = "e8cb363c-3b46-4de8-b40f-c27519427a61";
const deliveryId = "de753bbb-afe1-47d5-8d5f-e600cb58af9f";
const whatsappId = "wamid.ABLQ6_4y1g=";
const emailKey = Buffer.alloc(24, 71);
const whatsappKey = "local-whatsapp-fixture";
const numberId = "101010100010";
const env = { ...process.env };
const rpc = jest.fn();

function signedEmail(type: string, bounce?: string, valid = true) {
  const id = "msg_local123";
  const timestamp = String(Math.floor(Date.now() / 1000));
  const body = JSON.stringify({
    type,
    data: {
      email_id: emailId,
      tags: { rent_delivery_id: deliveryId },
      bounce: bounce ? { type: bounce } : undefined,
    },
  });
  const signature = createHmac("sha256", emailKey)
    .update(`${id}.${timestamp}.${body}`)
    .digest("base64");
  return new Request("https://example.invalid/api/notifications/rent/resend", {
    method: "POST",
    body,
    headers: {
      "svix-id": id,
      "svix-timestamp": timestamp,
      "svix-signature": `v1,${valid ? signature : "invalid"}`,
    },
  });
}

function signedWhatsApp(
  status = "delivered",
  sender = numberId,
  valid = true,
  messages?: {
    from: string;
    type: string;
    timestamp: string;
    text: { body: string };
  }[],
) {
  const body = JSON.stringify({
    object: "whatsapp_business_account",
    entry: [
      {
        changes: [
          {
            field: "messages",
            value: {
              metadata: { phone_number_id: sender },
              ...(messages
                ? { messages }
                : {
                    statuses: [
                      {
                        id: whatsappId,
                        status,
                        biz_opaque_callback_data: deliveryId,
                      },
                    ],
                  }),
            },
          },
        ],
      },
    ],
  });
  const signature = createHmac("sha256", whatsappKey)
    .update(body)
    .digest("hex");
  return new Request(
    "https://example.invalid/api/notifications/rent/whatsapp",
    {
      method: "POST",
      body,
      headers: {
        "x-hub-signature-256": `sha256=${valid ? signature : "0".repeat(64)}`,
      },
    },
  );
}

beforeEach(() => {
  jest.resetAllMocks();
  process.env = {
    ...env,
    RESEND_WEBHOOK_SECRET: `whsec_${emailKey.toString("base64")}`,
    WHATSAPP_APP_SECRET: whatsappKey,
    WHATSAPP_PHONE_NUMBER_ID: numberId,
    WHATSAPP_WEBHOOK_VERIFY_TOKEN: "fixture-challenge",
  };
  jest
    .mocked(createAdminClient)
    .mockReturnValue({ rpc } as unknown as ReturnType<
      typeof createAdminClient
    >);
  rpc.mockReturnValue({
    abortSignal: jest.fn().mockResolvedValue({ data: {}, error: null }),
  });
});

afterAll(() => {
  process.env = env;
});

test.each([
  ["email.sent", undefined, "accepted"],
  ["email.delivered", undefined, "delivered"],
  ["email.bounced", "Permanent", "bounced"],
  ["email.bounced", "Temporary", "failed"],
  ["email.complained", undefined, "complained"],
])(
  "records signed Resend %s evidence without copying the payload",
  async (type, bounce, status) => {
    expect((await resend(signedEmail(type, bounce))).status).toBe(204);
    expect(rpc).toHaveBeenCalledWith("apply_rent_notice_receipt", {
      p_channel: "email",
      p_provider_id: emailId,
      p_delivery_id: deliveryId,
      p_status: status,
    });
  },
);

test("ignores opens, clicks and unknown event types and rejects unverified Resend callbacks", async () => {
  expect((await resend(signedEmail("email.opened"))).status).toBe(204);
  expect((await resend(signedEmail("toString"))).status).toBe(204);
  expect(
    (await resend(signedEmail("email.delivered", undefined, false))).status,
  ).toBe(400);
  expect(rpc).not.toHaveBeenCalled();
});

test("verifies signed WhatsApp status and scopes evidence to the configured number", async () => {
  expect((await whatsapp(signedWhatsApp("read"))).status).toBe(204);
  expect((await whatsapp(signedWhatsApp("delivered", "99999999"))).status).toBe(
    204,
  );
  expect(
    (await whatsapp(signedWhatsApp("delivered", numberId, false))).status,
  ).toBe(400);
  expect(rpc).toHaveBeenCalledTimes(1);
  expect(rpc).toHaveBeenCalledWith("apply_rent_notice_receipt", {
    p_channel: "whatsapp",
    p_provider_id: whatsappId,
    p_delivery_id: deliveryId,
    p_status: "delivered",
  });
});

test("accepts a signed WhatsApp opt-out without saving the user's message", async () => {
  const second = Math.floor(Date.now() / 1000);
  const optOut = {
    from: "254712000731",
    type: "text",
    timestamp: String(second),
    text: { body: "  Acha!  " },
  };
  expect(
    (
      await whatsapp(
        signedWhatsApp("", numberId, true, [
          optOut,
          { ...optOut, timestamp: String(second - 1), text: { body: "STOP" } },
          {
            ...optOut,
            from: "254712000732",
            text: { body: "Can you stop by the house?" },
          },
        ]),
      )
    ).status,
  ).toBe(204);
  expect(rpc).toHaveBeenCalledTimes(1);
  expect(rpc).toHaveBeenCalledWith("stop_rent_notice_whatsapp", {
    p_phone: optOut.from,
    p_received_at: new Date(second * 1000).toISOString(),
  });
});

test("only echoes the WhatsApp subscription challenge with an exact configured token", async () => {
  const endpoint =
    "https://example.invalid/api/notifications/rent/whatsapp?hub.mode=subscribe&hub.challenge=abc";
  expect(
    challenge(new Request(`${endpoint}&hub.verify_token=wrong`)).status,
  ).toBe(403);
  const reply = challenge(
    new Request(`${endpoint}&hub.verify_token=fixture-challenge`),
  );
  expect(reply.status).toBe(200);
  expect(await reply.text()).toBe("abc");
});

test("asks the provider to retry a signed delivery status if the database is down", async () => {
  rpc.mockReturnValue({
    abortSignal: jest
      .fn()
      .mockResolvedValue({ data: null, error: { message: "outage" } }),
  });
  expect((await resend(signedEmail("email.delivered"))).status).toBe(503);
});
