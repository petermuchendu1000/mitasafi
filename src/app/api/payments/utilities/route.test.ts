/** @jest-environment node */

import { getPalplussCollectionConfig } from "@/lib/payments/palpluss";
import {
  readUtilityCheckout,
  startUtilityCheckout,
} from "@/lib/payments/palpluss-utilities";
import { createClient } from "@/lib/supabase/server";
import { GET, POST } from "./route";

jest.mock("server-only", () => ({}), { virtual: true });
jest.mock("@/lib/payments/palpluss", () => ({
  ...jest.requireActual("@/lib/payments/palpluss"),
  getPalplussCollectionConfig: jest.fn(),
}));
jest.mock("@/lib/payments/palpluss-utilities", () => ({
  ...jest.requireActual("@/lib/payments/palpluss-utilities"),
  readUtilityCheckout: jest.fn(),
  startUtilityCheckout: jest.fn(),
}));
jest.mock("@/lib/supabase/server", () => ({ createClient: jest.fn() }));

const actor = "e041bf7e-1221-4d67-919f-21e4526f79cd";
const invoiceId = "3f92bd4a-46e3-42d0-8646-3f31ac45ef98";
const origin = "https://example.invalid";
const url = `${origin}/api/payments/utilities`;
const config = {
  apiKey: "pp_test_fixture",
  webhookSecret: "fixture",
  callbackUrl: `${origin}/callback`,
  bookingChannelId: null,
};
const valid = { invoiceId, amount: 2_475.75, phoneNumber: "0712 345 678" };
const getUser = jest.fn();
const available = {
  success: true as const,
  quote: { amount: valid.amount, currency: "KES" as const },
  attempt: null,
  unavailableReason: undefined,
};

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
  getUser.mockResolvedValue({ data: { user: { id: actor } }, error: null });
  jest
    .mocked(createClient)
    .mockResolvedValue({ auth: { getUser } } as unknown as Awaited<
      ReturnType<typeof createClient>
    >);
  jest.mocked(getPalplussCollectionConfig).mockReturnValue(config);
  jest.mocked(readUtilityCheckout).mockResolvedValue(available);
  jest.mocked(startUtilityCheckout).mockResolvedValue(available);
});

test("returns the private server quote scoped to the actual signed-in payer", async () => {
  const response = await GET(
    new Request(`${url}?invoiceId=${invoiceId.toUpperCase()}&actor=foreign`),
  );
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(await response.json()).toEqual({
    success: true,
    quote: { amount: valid.amount, currency: "KES" },
    attempt: null,
  });
  expect(readUtilityCheckout).toHaveBeenCalledWith(actor, invoiceId, config);
  expect(
    (
      await GET(
        new Request(`${url}?invoiceId=${invoiceId}&invoiceId=${invoiceId}`),
      )
    ).status,
  ).toBe(400);
});

test("a successful request uses the normalized M-Pesa number and server actor", async () => {
  const response = await submit();
  expect(response.status).toBe(200);
  expect(startUtilityCheckout).toHaveBeenCalledWith(
    actor,
    invoiceId,
    valid.amount,
    "254712345678",
    config,
  );
});

test("rejects cross-origin, invalid content type, invalid amount, unknown fields and oversized requests", async () => {
  expect((await submit(valid, "https://other.invalid")).status).toBe(403);
  expect((await submit(valid, origin, "text/plain")).status).toBe(415);
  expect((await submit({ ...valid, amount: 2_475.751 })).status).toBe(400);
  expect((await submit({ ...valid, actorId: "other actor" })).status).toBe(400);
  expect(
    (await submit({ ...valid, phoneNumber: "01".repeat(500) })).status,
  ).toBe(400);
  expect((await submit({ ...valid, phoneNumber: "0312345678" })).status).toBe(
    400,
  );
  expect(getUser).not.toHaveBeenCalled();
  expect(startUtilityCheckout).not.toHaveBeenCalled();
});

test("does not start a payment anonymously or when Palpluss is unavailable", async () => {
  getUser.mockResolvedValueOnce({ data: { user: null }, error: null });
  expect((await submit()).status).toBe(401);
  jest.mocked(getPalplussCollectionConfig).mockReturnValueOnce(null);
  expect((await submit()).status).toBe(503);
  expect(startUtilityCheckout).not.toHaveBeenCalled();
});

test("returns a missing response for inaccessible invoices and conflict for a stale amount", async () => {
  jest.mocked(readUtilityCheckout).mockResolvedValueOnce("not_found");
  expect((await GET(new Request(`${url}?invoiceId=${invoiceId}`))).status).toBe(
    404,
  );
  jest.mocked(startUtilityCheckout).mockResolvedValueOnce("price_changed");
  expect((await submit()).status).toBe(409);
  jest.mocked(startUtilityCheckout).mockResolvedValueOnce(null);
  expect(await (await submit()).json()).toMatchObject({
    error: expect.stringContaining("Check the payment status"),
  });
});
