/** @jest-environment node */

import { createHmac } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { POST } from "./route";

jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));

const secret = Buffer.alloc(32, 5);
const otherSecret = Buffer.alloc(32, 7);
const sourceId = "7cde4c40-7d9a-42c5-a030-5c3e54a1e1d2";
const otherSourceId = "e041bf7e-1221-4d67-919f-21e4526f79cd";
const amount = 4_800.25;
const env = process.env;
const api = "https://example.invalid/api/payments/rent/settlement-feed";
const now = new Date("2026-12-08T21:46:00.000Z");
const nowSeconds = Math.floor(now.getTime() / 1000);
const entry = {
  sourceId,
  externalId: "statement-202612:credit/1",
  postedOn: "2026-12-09",
  amount,
  currency: "KES",
  receipt: "xq96dh4f11",
};
const rpc = jest.fn();
const abortSignal = jest.fn();

function signedRequest(
  body = JSON.stringify(entry),
  signedWith = secret,
  timestamp = nowSeconds,
  url = api,
) {
  const digest = createHmac("sha256", signedWith)
    .update(`v1.${timestamp}.`)
    .update(body)
    .digest("hex");
  return new Request(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "X-Rent-Settlement-Timestamp": String(timestamp),
      "X-Rent-Settlement-Signature": `v1=${digest}`,
    },
    body,
  });
}

beforeEach(() => {
  jest.useFakeTimers({ now });
  process.env = {
    ...env,
    RENT_SETTLEMENT_FEED_KEYS: JSON.stringify({
      [sourceId]: secret.toString("base64"),
      [otherSourceId]: otherSecret.toString("base64").replace(/=+$/, ""),
    }),
  };
  abortSignal
    .mockReset()
    .mockResolvedValue({ data: { outcome: "accepted" }, error: null });
  rpc.mockReset().mockReturnValue({ abortSignal });
  jest
    .mocked(createAdminClient)
    .mockReturnValue({ rpc } as unknown as ReturnType<
      typeof createAdminClient
    >);
});

afterEach(() => {
  jest.useRealTimers();
  process.env = env;
});

test("authenticates exact source bytes and accepts the current Nairobi date", async () => {
  const request = signedRequest(`\n${JSON.stringify(entry, null, 2)}\n`);
  const response = await POST(request);
  expect(response.status).toBe(204);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.text()).toBe("");
  expect(rpc).toHaveBeenCalledWith("ingest_rent_settlement_entry", {
    p_source_id: sourceId,
    p_external_id: entry.externalId,
    p_posted_on: entry.postedOn,
    p_amount: amount,
    p_currency: "KES",
    p_receipt: entry.receipt.toUpperCase(),
  });
});

test("acknowledges identical replays and refuses changed evidence with the original ID", async () => {
  abortSignal
    .mockResolvedValueOnce({ data: { outcome: "accepted", id: "private-id" } })
    .mockResolvedValueOnce({ data: { outcome: "duplicate", id: "private-id" } })
    .mockResolvedValueOnce({ data: { outcome: "conflict", id: "private-id" } });
  expect((await POST(signedRequest())).status).toBe(204);
  expect((await POST(signedRequest())).status).toBe(204);
  const conflict = await POST(
    signedRequest(JSON.stringify({ ...entry, amount: amount + 1 })),
  );
  expect(conflict.status).toBe(409);
  expect(await conflict.json()).toEqual({ code: "entry_conflict" });
  expect(rpc.mock.calls[0]).toEqual(rpc.mock.calls[1]);
  expect(rpc.mock.calls[2][1]).toMatchObject({
    p_external_id: entry.externalId,
    p_amount: amount + 1,
  });
});

test("rejects unauthenticated, mismatched and altered payloads before any database call", async () => {
  const unsigned = new Request(api, {
    method: "POST",
    body: JSON.stringify(entry),
    headers: { "Content-Type": "application/json" },
  });
  const valid = signedRequest();
  const forged = new Request(api, {
    method: "POST",
    headers: valid.headers,
    body: JSON.stringify({ ...entry, amount: amount + 1 }),
  });
  for (const request of [
    unsigned,
    forged,
    signedRequest(JSON.stringify(entry), otherSecret),
  ]) {
    const response = await POST(request);
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ code: "invalid_signature" });
  }
  expect(rpc).not.toHaveBeenCalled();
});

test("rejects stale, future and repeated headers", async () => {
  const repeated = signedRequest();
  repeated.headers.append(
    "x-rent-settlement-signature",
    repeated.headers.get("x-rent-settlement-signature")!,
  );
  const repeatedTime = signedRequest();
  repeatedTime.headers.append(
    "x-rent-settlement-timestamp",
    String(nowSeconds),
  );
  for (const request of [
    signedRequest(JSON.stringify(entry), secret, nowSeconds - 301),
    signedRequest(JSON.stringify(entry), secret, nowSeconds + 301),
    repeated,
    repeatedTime,
  ])
    expect((await POST(request)).status).toBe(401);
  expect(rpc).not.toHaveBeenCalled();
});

test.each([
  { postedOn: "2026-02-29" },
  { postedOn: "2026-12-10" },
  { postedOn: "2026-12-09T01:00:00+03:00" },
  { amount: 4800.255 },
  { amount: 10_000_000_000 },
  { amount: -100 },
  { currency: "USD" },
  { receipt: "0482230923" },
  { externalId: "a reference with spaces" },
  { landlordId: "client-supplied" },
])("rejects invalid signed fields %j", async (fields) => {
  const response = await POST(
    signedRequest(JSON.stringify({ ...entry, ...fields })),
  );
  expect(response.status).toBe(400);
  expect(rpc).not.toHaveBeenCalled();
});

test("bounds the raw payload and rejects credentials in URL query parameters", async () => {
  const raw = `${JSON.stringify(entry)}${" ".repeat(2050)}`;
  expect((await POST(signedRequest(raw))).status).toBe(400);
  expect(
    (
      await POST(
        signedRequest(
          JSON.stringify(entry),
          secret,
          nowSeconds,
          `${api}?key=fixture`,
        ),
      )
    ).status,
  ).toBe(400);
  expect(rpc).not.toHaveBeenCalled();
});

test("fails closed when one secret is reused or a configured key does not decode exactly", async () => {
  process.env.RENT_SETTLEMENT_FEED_KEYS = JSON.stringify({
    [sourceId]: secret.toString("base64"),
    [otherSourceId]: secret.toString("base64").replace(/=+$/, ""),
  });
  expect((await POST(signedRequest())).status).toBe(503);
  process.env.RENT_SETTLEMENT_FEED_KEYS = JSON.stringify({
    [sourceId]: "A".repeat(44),
  });
  expect((await POST(signedRequest())).status).toBe(503);
  expect(rpc).not.toHaveBeenCalled();
});

test("permits receipt-free entries for review and distinguishes an unavailable bound source", async () => {
  abortSignal.mockResolvedValueOnce({ data: { outcome: "unavailable" } });
  const request = signedRequest(
    JSON.stringify({ ...entry, sourceId: otherSourceId, receipt: undefined }),
    otherSecret,
  );
  const response = await POST(request);
  expect(response.status).toBe(404);
  expect(await response.json()).toEqual({ code: "source_unavailable" });
  expect(rpc).toHaveBeenCalledWith("ingest_rent_settlement_entry", {
    p_source_id: otherSourceId,
    p_external_id: entry.externalId,
    p_posted_on: entry.postedOn,
    p_amount: amount,
    p_currency: "KES",
  });
});

test("keeps persistence errors private and retryable", async () => {
  abortSignal.mockRejectedValue(new Error("private database detail"));
  const response = await POST(signedRequest());
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ code: "feed_unavailable" });
});
