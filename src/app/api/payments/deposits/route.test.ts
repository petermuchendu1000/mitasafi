/** @jest-environment node */

import { getPalplussCollectionConfig } from "@/lib/payments/palpluss";
import {
  readDepositCheckout,
  startDepositCheckout,
} from "@/lib/payments/palpluss-deposits";
import { createClient } from "@/lib/supabase/server";
import { GET, POST } from "./route";

jest.mock("server-only", () => ({}), { virtual: true });
jest.mock("@/lib/payments/palpluss", () => ({
  ...jest.requireActual("@/lib/payments/palpluss"),
  getPalplussCollectionConfig: jest.fn(),
}));
jest.mock("@/lib/payments/palpluss-deposits", () => ({
  readDepositCheckout: jest.fn(),
  startDepositCheckout: jest.fn(),
}));
jest.mock("@/lib/supabase/server", () => ({ createClient: jest.fn() }));

const payer = "e041bf7e-1221-4d67-919f-21e4526f79cd";
const leaseId = "3f92bd4a-46e3-42d0-8646-3f31ac45ef98";
const origin = "https://example.invalid";
const url = `${origin}/api/payments/deposits`;
const config = {
  apiKey: "pp_test_example",
  webhookSecret: "fixture",
  callbackUrl: `${origin}/callback`,
  bookingChannelId: null,
};
const valid = { leaseId, amount: 24_775.75, phoneNumber: "0712 345 678" };
const available = {
  success: true as const,
  quote: { amount: valid.amount, currency: "KES" as const },
  attempt: null,
  unavailableReason: undefined,
};
const getUser = jest.fn();

function submit(
  value: unknown = valid,
  from = origin,
  contentType = "application/json",
) {
  return POST(
    new Request(url, {
      method: "POST",
      headers: { origin: from, "content-type": contentType },
      body: JSON.stringify(value),
    }),
  );
}

beforeEach(() => {
  jest.resetAllMocks();
  getUser.mockResolvedValue({ data: { user: { id: payer } }, error: null });
  jest
    .mocked(createClient)
    .mockResolvedValue({ auth: { getUser } } as unknown as Awaited<
      ReturnType<typeof createClient>
    >);
  jest.mocked(getPalplussCollectionConfig).mockReturnValue(config);
  jest.mocked(readDepositCheckout).mockResolvedValue(available);
  jest.mocked(startDepositCheckout).mockResolvedValue(available);
});

test("reads one security deposit for the authenticated renter", async () => {
  const response = await GET(
    new Request(`${url}?leaseId=${leaseId.toUpperCase()}&actor=untrusted`),
  );
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(readDepositCheckout).toHaveBeenCalledWith(payer, leaseId, config);
  expect(await response.json()).toEqual({
    success: true,
    quote: available.quote,
    attempt: null,
  });
  expect(
    (await GET(new Request(`${url}?leaseId=${leaseId}&leaseId=${leaseId}`)))
      .status,
  ).toBe(400);
  jest.mocked(readDepositCheckout).mockResolvedValueOnce("not_found");
  expect((await GET(new Request(`${url}?leaseId=${leaseId}`))).status).toBe(
    404,
  );
});

test("allows only the intended same-origin JSON deposit form to request the exact full amount", async () => {
  expect((await submit(valid, "https://other.invalid")).status).toBe(403);
  expect((await submit(valid, origin, "text/plain")).status).toBe(415);
  expect((await submit({ ...valid, amount: 24_775.751 })).status).toBe(400);
  expect(
    (await submit({ ...valid, phoneNumber: "0".repeat(800) })).status,
  ).toBe(400);
  expect((await submit({ ...valid, p_actor_id: "attacker" })).status).toBe(400);
  expect(startDepositCheckout).not.toHaveBeenCalled();
  expect((await submit()).status).toBe(200);
  expect(startDepositCheckout).toHaveBeenCalledWith(
    payer,
    leaseId,
    valid.amount,
    "254712345678",
    config,
  );
});

test("blocks anonymous payment, handles stale quotes and preserves ambiguous confirmation", async () => {
  getUser.mockResolvedValueOnce({ data: { user: null }, error: null });
  expect((await submit()).status).toBe(401);
  jest.mocked(startDepositCheckout).mockResolvedValueOnce("price_changed");
  expect((await submit()).status).toBe(409);
  jest.mocked(startDepositCheckout).mockResolvedValueOnce(null);
  const response = await submit();
  expect(response.status).toBe(503);
  expect(await response.json()).toMatchObject({
    error: expect.stringContaining("Check the payment status"),
  });
});
