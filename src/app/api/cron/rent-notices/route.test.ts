/** @jest-environment node */

import {
  enabledRentNoticeChannels,
  sendRentNotice,
} from "@/lib/notifications/rent-provider";
import { createAdminClient } from "@/lib/supabase/admin";
import { POST } from "./route";

jest.mock("@/lib/notifications/rent-provider", () => ({
  enabledRentNoticeChannels: jest.fn(),
  sendRentNotice: jest.fn(),
}));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));

const deliveryId = "de753bbb-afe1-47d5-8d5f-e600cb58af9f";
const claimToken = "4a907597-ab9a-478c-abb8-94727bf9c1ec";
const providerId = "e8cb363c-3b46-4de8-b40f-c27519427a61";
const item = {
  id: deliveryId,
  claim_token: claimToken,
  kind: "due_today",
  channel: "email",
  contact: "tenant@example.invalid",
  month: "2026-12",
  amount: 6750.5,
  currency: "KES",
  due_on: "2026-12-08",
  attempt_id: null,
};
const initialSecret = process.env.CRON_SECRET;
const rpc = jest.fn();

function response(data: unknown, error: unknown = null) {
  return { abortSignal: jest.fn().mockResolvedValue({ data, error }) };
}

function run(secret?: string) {
  return POST(
    new Request("https://example.invalid/api/cron/rent-notices", {
      method: "POST",
      ...(secret && { headers: { authorization: `Bearer ${secret}` } }),
    }),
  );
}

beforeEach(() => {
  jest.resetAllMocks();
  process.env.CRON_SECRET = "local-rent-job";
  jest
    .mocked(createAdminClient)
    .mockReturnValue({ rpc } as unknown as ReturnType<
      typeof createAdminClient
    >);
  jest.mocked(enabledRentNoticeChannels).mockReturnValue(["email"]);
  jest
    .mocked(sendRentNotice)
    .mockResolvedValue({ status: "accepted", providerId });
  rpc.mockImplementation((name) => {
    if (name === "queue_rent_notices")
      return response({
        notices_queued: 1,
        deliveries_queued: 1,
        remaining: false,
      });
    if (name === "claim_rent_notice_deliveries") return response([item]);
    return response({ status: "accepted" });
  });
});

afterAll(() => {
  if (initialSecret === undefined) delete process.env.CRON_SECRET;
  else process.env.CRON_SECRET = initialSecret;
});

test("rejects expired or unauthorized callers before touching the private queue", async () => {
  expect((await run()).status).toBe(401);
  expect((await run("wrong-secret")).status).toBe(401);
  expect(rpc).not.toHaveBeenCalled();
  expect(sendRentNotice).not.toHaveBeenCalled();
});

test("uses the DB’s reservation and reports aggregate counts without revealing contact or provider identifiers", async () => {
  const output = await run("local-rent-job");
  expect(output.status).toBe(200);
  expect(rpc).toHaveBeenCalledWith("claim_rent_notice_deliveries", {
    p_channels: ["email"],
    p_limit: 12,
  });
  expect(sendRentNotice).toHaveBeenCalledWith(
    expect.objectContaining({
      id: deliveryId,
      amount: 6750.5,
      channel: "email",
    }),
  );
  expect(rpc).toHaveBeenCalledWith("finish_rent_notice_delivery", {
    p_delivery_id: deliveryId,
    p_claim_token: claimToken,
    p_outcome: "accepted",
    p_provider_id: providerId,
  });
  const body = await output.text();
  expect(JSON.parse(body)).toMatchObject({
    success: true,
    noticesQueued: 1,
    externalClaimed: 1,
    outcomes: { accepted: 1 },
  });
  expect(body).not.toContain(item.contact);
  expect(body).not.toContain(providerId);
});

test("keeps in-app queuing available if every external channel is off", async () => {
  jest.mocked(enabledRentNoticeChannels).mockReturnValue([]);
  rpc.mockImplementation((name) =>
    name === "queue_rent_notices"
      ? response({ notices_queued: 3, deliveries_queued: 0, remaining: false })
      : response([]),
  );
  const output = await run("local-rent-job");
  expect(await output.json()).toMatchObject({
    success: true,
    noticesQueued: 3,
    externalClaimed: 0,
  });
  expect(sendRentNotice).not.toHaveBeenCalled();
});

test("reports a signed delivery that completed before the worker recorded acceptance", async () => {
  rpc.mockImplementationOnce(() =>
    response({ notices_queued: 0, deliveries_queued: 0, remaining: false }),
  );
  rpc.mockImplementationOnce(() => response([item]));
  rpc.mockImplementationOnce(() => response({ status: "delivered" }));
  const output = await run("local-rent-job");
  expect(await output.json()).toMatchObject({
    outcomes: { accepted: 0, delivered: 1 },
  });
});

test("a provider timeout on non-idempotent SMS remains unknown and is not automatically retried", async () => {
  jest.mocked(enabledRentNoticeChannels).mockReturnValue(["sms"]);
  jest.mocked(sendRentNotice).mockResolvedValue({ status: "unknown" });
  rpc.mockImplementation((name) => {
    if (name === "queue_rent_notices")
      return response({
        notices_queued: 0,
        deliveries_queued: 0,
        remaining: false,
      });
    if (name === "claim_rent_notice_deliveries")
      return response([{ ...item, channel: "sms", contact: "+254700000001" }]);
    return response({ status: "unknown" });
  });
  const output = await run("local-rent-job");
  expect(sendRentNotice).toHaveBeenCalledTimes(1);
  expect(await output.json()).toMatchObject({
    outcomes: { unknown: 1, retry: 0 },
  });
  expect(rpc).toHaveBeenLastCalledWith(
    "finish_rent_notice_delivery",
    expect.objectContaining({ p_outcome: "unknown" }),
  );
});

test("a stalled result is left for recovery without a process-level resend", async () => {
  rpc.mockImplementationOnce(() =>
    response({ notices_queued: 0, deliveries_queued: 0, remaining: false }),
  );
  rpc.mockImplementationOnce(() => response([item]));
  rpc.mockImplementationOnce(() =>
    response(null, { message: "fixture outage" }),
  );
  const output = await run("local-rent-job");
  expect(output.status).toBe(503);
  expect(sendRentNotice).toHaveBeenCalledTimes(1);
  expect(await output.json()).toMatchObject({
    success: false,
    outcomes: { unrecorded: 1 },
  });
});
