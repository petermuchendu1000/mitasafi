/** @jest-environment node */

import { createHmac } from "node:crypto";
import { after } from "next/server";
import {
  processPalplussDelivery,
  savePalplussDelivery,
} from "@/lib/payments/palpluss-deliveries";
import { POST } from "./route";

jest.mock("server-only", () => ({}), { virtual: true });
jest.mock("next/server", () => ({ after: jest.fn() }));
jest.mock("@/lib/payments/palpluss-deliveries", () => ({
  processPalplussDelivery: jest.fn(),
  savePalplussDelivery: jest.fn(),
}));

const key = Buffer.alloc(32, 11);
const body = JSON.stringify({
  event: "transaction.updated",
  event_type: "transaction.success",
  livemode: false,
  transaction: {
    type: "STK",
    status: "SUCCESS",
    amount: 1000,
    currency: "KES",
    external_reference: "RA1234567890",
    id: "ee116dc0-6cf7-4b15-9a98-a5062da86149",
    mpesa_receipt: "SFG12ABCDE",
  },
});
const env = process.env;

function request(raw: string, authentic = true) {
  const id = "msg_fixture";
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = createHmac("sha256", key)
    .update(`${id}.${timestamp}.${raw}`)
    .digest("base64");
  return new Request(
    "https://app.example.invalid/api/payments/palpluss/webhook",
    {
      method: "POST",
      headers: {
        "webhook-id": id,
        "webhook-timestamp": timestamp,
        "webhook-signature": `v1,${authentic ? signature : "invalid"}`,
      },
      body: raw,
    },
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  process.env = {
    ...env,
    PALPLUSS_MODE: "test",
    PALPLUSS_API_KEY: "pp_test_fixture",
    PALPLUSS_WEBHOOK_SECRET: `whsec_${key.toString("base64")}`,
  };
  jest.mocked(savePalplussDelivery).mockResolvedValue(true);
});
afterEach(() => {
  process.env = env;
});

test("rejects unauthenticated payment notifications before a database write", async () => {
  expect((await POST(request(body, false))).status).toBe(400);
  expect(savePalplussDelivery).not.toHaveBeenCalled();
  expect(after).not.toHaveBeenCalled();
});

test("durably saves the signed receipt before acknowledging and scheduling verification", async () => {
  expect((await POST(request(body))).status).toBe(204);
  expect(savePalplussDelivery).toHaveBeenCalledWith(
    "msg_fixture",
    expect.objectContaining({
      receipt: "SFG12ABCDE",
      reference: "RA1234567890",
    }),
  );
  const callback = jest.mocked(after).mock.calls[0][0];
  if (typeof callback === "function") await callback();
  expect(processPalplussDelivery).toHaveBeenCalledTimes(1);
});

test("asks Palpluss to retry if the database did not accept the event", async () => {
  jest.mocked(savePalplussDelivery).mockResolvedValue(false);
  expect((await POST(request(body))).status).toBe(503);
  expect(after).not.toHaveBeenCalled();
});

test("a signed simulation cannot enter the live reconciliation queue", async () => {
  process.env.PALPLUSS_MODE = "live";
  process.env.PALPLUSS_API_KEY = "pp_live_fixture";
  const simulated = JSON.stringify({ ...JSON.parse(body), livemode: false });
  expect((await POST(request(simulated))).status).toBe(204);
  expect(savePalplussDelivery).not.toHaveBeenCalled();
});

test("a signed live callback cannot enter the test reconciliation queue", async () => {
  const live = JSON.stringify({ ...JSON.parse(body), livemode: undefined });
  expect((await POST(request(live))).status).toBe(204);
  expect(savePalplussDelivery).not.toHaveBeenCalled();
});

test("durably queues a valid utility reference through the common signed webhook", async () => {
  const utility = body.replace("RA1234567890", "UA1234567890");
  expect((await POST(request(utility))).status).toBe(204);
  expect(savePalplussDelivery).toHaveBeenCalledWith(
    "msg_fixture",
    expect.objectContaining({ reference: "UA1234567890" }),
  );
  expect((await POST(request(utility, false))).status).toBe(400);
  expect(savePalplussDelivery).toHaveBeenCalledTimes(1);
});

test("accepts security deposit references only through the signed webhook", async () => {
  const deposit = body.replace("RA1234567890", "DA1234567890");
  expect((await POST(request(deposit))).status).toBe(204);
  expect((await POST(request(deposit, false))).status).toBe(400);
  expect(savePalplussDelivery).toHaveBeenCalledTimes(1);
  expect(savePalplussDelivery).toHaveBeenCalledWith(
    "msg_fixture",
    expect.objectContaining({ reference: "DA1234567890" }),
  );
});
