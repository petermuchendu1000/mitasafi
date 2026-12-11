/** @jest-environment node */

import { createHmac } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { POST } from "./route";

jest.mock("server-only", () => ({}), { virtual: true });
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));

const merchantId = "a2eb5c19-3076-405d-91d2-a67c11272956";
const channelId = "b2868c0c-de76-4802-920a-f76d732f60c8";
const payoutId = "070cb63f-7e10-456d-8916-81955fe796c2";
const transactionId = "fb907c38-01f5-4186-a4b2-d8037bbed777";
const key = Buffer.alloc(32, 34);
const secret = `whsec_${key.toString("base64")}`;
const rpc = jest.fn();
const record = jest.fn();
const env = process.env;
const payload = {
  event: "transaction.updated",
  event_type: "transaction.success",
  transaction: {
    id: transactionId,
    tenant_id: merchantId,
    type: "B2C",
    status: "SUCCESS",
    amount: 1800,
    currency: "KES",
    phone_number: "254712345678",
    external_reference: `PW-${payoutId}`,
    mpesa_receipt: "RGT42AB8CQ",
    created_at: "2026-12-10T12:45:16.123456Z",
    updated_at: "2026-12-10T12:46:16Z",
  },
};

function callback(body: unknown, signingKey = key, age = 0) {
  const raw = JSON.stringify(body);
  const id = "msg_fixture";
  const timestamp = String(Math.floor(Date.now() / 1000) - age);
  const signature = createHmac("sha256", signingKey)
    .update(`${id}.${timestamp}.${raw}`)
    .digest("base64");
  return new Request("https://example.invalid/api/payments/palpluss/provider-payout-webhook", {
    method: "POST",
    body: raw,
    headers: {
      "webhook-id": id,
      "webhook-timestamp": timestamp,
      "webhook-signature": `v1,${signature}`,
    },
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  process.env = {
    ...env,
    PROVIDER_PAYOUT_MONITORING_ENABLED: "true",
    PROVIDER_PAYOUT_DISPATCH_ENABLED: "false",
    PROVIDER_PAYOUT_WEBHOOK_SECRET: secret,
    PROVIDER_PAYOUT_ACCOUNT: JSON.stringify({
      merchantId,
      channelId,
      dispatchKeyId: "93265904-8361-47e7-a66d-a529084e7f49",
      dispatchApiKey: "pp_live_fixture_payout_dispatch_key",
      readKeyId: "584d73c7-562e-4644-9104-200547bfa636",
      readApiKey: "pp_live_fixture_payout_readonly_key",
    }),
    PALPLUSS_API_KEY: "",
    PALPLUSS_WEBHOOK_SECRET: "",
    DEPOSIT_REFUND_DISPATCH_ACCOUNTS: "",
    DEPOSIT_REFUND_MONITORING_ACCOUNTS: "",
  };
  jest.mocked(createAdminClient).mockReturnValue({ rpc } as never);
  rpc.mockReturnValue({ abortSignal: record });
  record.mockResolvedValue({ data: "recorded", error: null });
});

afterEach(() => {
  process.env = env;
});

it("durably records the documented terminal callback with dispatch paused", async () => {
  const response = await POST(callback(payload));
  expect(response.status).toBe(204);
  expect(await response.text()).toBe("");
  expect(rpc).toHaveBeenCalledWith("record_provider_payout_receipt", {
    p_payout_id: payoutId,
    p_merchant_id: merchantId,
    p_channel_id: null,
    p_transaction_id: transactionId,
    p_amount: 1800,
    p_phone: "254712345678",
    p_receipt: "RGT42AB8CQ",
    p_created_at: "2026-12-10T12:45:16.123456Z",
    p_occurred_at: "2026-12-10T12:46:16Z",
  });
});

it("rejects unsigned or stale messages before attempting to write", async () => {
  expect((await POST(callback(payload, Buffer.alloc(32, 35)))).status).toBe(400);
  expect((await POST(callback(payload, key, 301))).status).toBe(400);
  expect(createAdminClient).not.toHaveBeenCalled();
});

it("requires a signing secret distinct from the collections secret", async () => {
  process.env.PALPLUSS_WEBHOOK_SECRET = secret;
  expect((await POST(callback(payload))).status).toBe(503);
  expect(createAdminClient).not.toHaveBeenCalled();
});

it.each([
  { type: "STK" },
  { status: "FAILED" },
  { livemode: false },
  { tenant_id: payoutId },
  { channel_id: payoutId },
  { external_reference: `DF-${payoutId}` },
  { mpesa_receipt: null },
  { amount: 1800.05 },
])("ignores a signed event outside the provider payout receipt contract %p", async (override) => {
  const foreign = { ...payload, transaction: { ...payload.transaction, ...override } };
  expect((await POST(callback(foreign))).status).toBe(204);
  expect(createAdminClient).not.toHaveBeenCalled();
});

it("asks for delivery retry after a database error without echoing callback data", async () => {
  record.mockResolvedValue({ data: null, error: { code: "08006" } });
  const response = await POST(callback(payload));
  expect(response.status).toBe(503);
  expect(await response.text()).toBe("");
});

it("acknowledges a deduplicated callback", async () => {
  record.mockResolvedValue({ data: "duplicate", error: null });
  expect((await POST(callback(payload))).status).toBe(204);
});
