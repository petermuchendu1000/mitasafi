/** @jest-environment node */

import { createHmac } from "node:crypto";
import {
  getPalplussTransaction,
  initiatePalplussStk,
  normalizePalplussPhone,
  verifyPalplussWebhook,
} from "./palpluss";

jest.mock("server-only", () => ({}), { virtual: true });

const key = Buffer.alloc(32, 7);
const config = {
  apiKey: "pp_test_fixture",
  webhookSecret: `whsec_${key.toString("base64")}`,
  callbackUrl: "https://app.example.invalid/api/payments/palpluss/webhook",
  bookingChannelId: null,
};
const transactionId = "b55e17b3-fa32-4d80-ae98-2452e532da49";
const channelId = "55eb6c91-2042-48e3-aa9b-6d63cf71559b";
const reference = "RB23456789AB";
const phone = "254712340987";
const request = {
  phone,
  amount: 8_400.25,
  reference,
  description: "Rent payment",
  channelId,
  idempotencyKey: transactionId,
};
const originalFetch = global.fetch;

afterEach(() => {
  global.fetch = originalFetch;
});

test("signs the exact raw bytes and enforces a timestamp window", () => {
  const bytes = Buffer.from('{"amount": 80, "memo": "rent"}\n');
  const id = "msg_fixture";
  const timestamp = "1780000000";
  const hmac = createHmac("sha256", key)
    .update(`${id}.${timestamp}.`)
    .update(bytes)
    .digest("base64");
  const headers = new Headers({
    "webhook-id": id,
    "webhook-timestamp": timestamp,
    "webhook-signature": `v1,unrelated v1,${hmac}`,
  });
  expect(
    verifyPalplussWebhook(bytes, headers, config.webhookSecret, 1780000000000),
  ).toBe(true);
  expect(
    verifyPalplussWebhook(
      Buffer.from('{"amount":80,"memo":"rent"}'),
      headers,
      config.webhookSecret,
      1780000000000,
    ),
  ).toBe(false);
  expect(
    verifyPalplussWebhook(bytes, headers, config.webhookSecret, 1780000301000),
  ).toBe(false);
  expect(
    verifyPalplussWebhook(bytes, headers, config.webhookSecret, 1779999699000),
  ).toBe(false);
});

test.each([
  [reference, "Rent payment"],
  ["UB23456789AB", "Utility bill"],
  ["DB23456789AB", "Deposit"],
])(
  "uses Basic auth and sends the immutable %s charge once",
  async (reference, description) => {
    const charge = { ...request, reference, description };
    const fetcher = jest.fn().mockResolvedValue(
      Response.json({
        success: true,
        data: {
          transactionId,
          channelId,
          accountReference: reference,
          amount: request.amount,
          currency: "KES",
          type: "STK",
          status: "PENDING",
          phone,
        },
      }),
    );
    global.fetch = fetcher;
    expect(await initiatePalplussStk(config, charge)).toMatchObject({
      id: transactionId,
      channelId,
      reference,
      amount: request.amount,
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
    const [url, options] = fetcher.mock.calls[0];
    expect(url).toBe("https://api.palpluss.com/v1/payments/stk");
    expect(options.headers).toMatchObject({
      Authorization: `Basic ${Buffer.from("pp_test_fixture:").toString("base64")}`,
      "Idempotency-Key": transactionId,
    });
    expect(JSON.parse(options.body)).toEqual({
      phone,
      amount: request.amount,
      accountReference: reference,
      transactionDesc: description,
      channelId,
      callbackUrl: config.callbackUrl,
    });
  },
);

test("leaves network failures indeterminate and prevents a second STK request", async () => {
  const fetcher = jest.fn().mockRejectedValue(new Error("timeout"));
  global.fetch = fetcher;
  await expect(initiatePalplussStk(config, request)).rejects.toMatchObject({
    definitive: false,
  });
  expect(fetcher).toHaveBeenCalledTimes(1);
});

test("a test-prefixed key switched to live cannot start a simulated checkout", async () => {
  const fetcher = jest
    .fn()
    .mockResolvedValue(
      Response.json({ success: true, data: { mode: "live", livemode: true } }),
    );
  global.fetch = fetcher;
  await expect(
    initiatePalplussStk({ ...config, mode: "test" }, request),
  ).rejects.toMatchObject({ definitive: true });
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(fetcher).toHaveBeenCalledWith(
    "https://api.palpluss.com/v1/api-key",
    expect.objectContaining({ method: "GET" }),
  );
});

test("recognizes a structured refusal and rejects a differently identified status result", async () => {
  const fetcher = jest
    .fn()
    .mockResolvedValueOnce(
      Response.json(
        { success: false, error: { code: "INSUFFICIENT_SERVICE_BALANCE" } },
        { status: 402 },
      ),
    );
  global.fetch = fetcher;
  await expect(initiatePalplussStk(config, request)).rejects.toMatchObject({
    definitive: true,
  });
  fetcher.mockResolvedValueOnce(
    Response.json({
      success: true,
      data: {
        transactionId: channelId,
        type: "STK",
        status: "SUCCESS",
        amount: request.amount,
        currency: "KES",
      },
    }),
  );
  await expect(
    getPalplussTransaction(config, transactionId),
  ).rejects.toMatchObject({ definitive: false });
});

test("a rejected channel releases the attempt while an unknown route response stays unresolved", async () => {
  const rejected = (code: string) =>
    Response.json({ success: false, error: { code } }, { status: 404 });
  global.fetch = jest
    .fn()
    .mockResolvedValueOnce(rejected("CHANNEL_NOT_FOUND"))
    .mockResolvedValueOnce(rejected("OTHER_ERROR"));
  await expect(initiatePalplussStk(config, request)).rejects.toMatchObject({
    definitive: true,
  });
  await expect(initiatePalplussStk(config, request)).rejects.toMatchObject({
    definitive: false,
  });
});

test("normalizes one Kenyan mobile format without accepting extra characters", () => {
  expect(normalizePalplussPhone("+254 712-340-987")).toBe(phone);
  expect(normalizePalplussPhone("0712340987")).toBe(phone);
  expect(normalizePalplussPhone("call 0712340987")).toBeNull();
});
