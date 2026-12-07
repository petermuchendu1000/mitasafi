/** @jest-environment node */

import { journeyPreferenceHeader } from "@/lib/analytics/journey";
import { createAdminClient } from "@/lib/supabase/admin";
import { POST } from "./route";

jest.mock("server-only", () => ({}), { virtual: true });
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));

const origin = "https://example.test";
const demand = {
  market: "rentals",
  area: "juja",
  category: "bedsitter",
  budget: "under_20k",
  outcome: "no_matches",
};
const abortSignal = jest.fn();
const rpc = jest.fn(() => ({ abortSignal }));

function observe(body: unknown, headers: Record<string, string> = {}) {
  return POST(
    new Request(`${origin}/api/analytics/demand`, {
      method: "POST",
      headers: {
        origin,
        "content-type": "application/json",
        [journeyPreferenceHeader]: "on",
        ...headers,
      },
      body: JSON.stringify(body),
    }),
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  jest
    .mocked(createAdminClient)
    .mockReturnValue({ rpc } as unknown as ReturnType<
      typeof createAdminClient
    >);
  abortSignal.mockResolvedValue({ error: null });
});

test("writes the closed result and approved public filters only", async () => {
  const response = await observe(demand);
  expect(response.status).toBe(204);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(rpc).toHaveBeenCalledWith("record_marketplace_demand", {
    p_market: "rentals",
    p_area: "juja",
    p_category: "bedsitter",
    p_budget: "under_20k",
    p_outcome: "no_matches",
  });
});

test.each([
  { ...demand, area: "private geo coordinate" },
  { ...demand, category: "plumbing" },
  { ...demand, budget: 23456 },
  { ...demand, outcome: "timeout" },
  { ...demand, query: "raw search" },
])("strictly rejects malformed demand values %#", async (body) => {
  expect((await observe(body)).status).toBe(400);
  expect(createAdminClient).not.toHaveBeenCalled();
});

test.each([
  [journeyPreferenceHeader, ""],
  ["sec-gpc", "1"],
  ["dnt", "1"],
  ["cookie", "mitasafi_analytics=off"],
])("skips collection for privacy state %s", async (name, value) => {
  expect((await observe(demand, { [name]: value })).status).toBe(204);
  expect(createAdminClient).not.toHaveBeenCalled();
});

test("rejects a different origin and keeps write errors private", async () => {
  expect(
    (await observe(demand, { origin: "https://elsewhere.test" })).status,
  ).toBe(403);
  expect(createAdminClient).not.toHaveBeenCalled();
  abortSignal.mockResolvedValueOnce({ error: { message: "private" } });
  const response = await observe(demand);
  expect(response.status).toBe(503);
  expect(await response.text()).toBe("");
});
