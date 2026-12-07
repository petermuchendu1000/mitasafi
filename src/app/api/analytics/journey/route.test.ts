/** @jest-environment node */

import { journeyPreferenceHeader } from "@/lib/analytics/journey";
import { createAdminClient } from "@/lib/supabase/admin";
import { POST } from "./route";

jest.mock("server-only", () => ({}), { virtual: true });
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));

const url = "https://example.test";
const active = {
  surface: "rentals",
  kind: "active",
  bucket: "browser",
  value: 29,
};
const abortSignal = jest.fn();
const rpc = jest.fn(() => ({ abortSignal }));

function observe(body: unknown, headers: Record<string, string> = {}) {
  return POST(
    new Request(`${url}/api/analytics/journey`, {
      method: "POST",
      headers: {
        origin: url,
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

test("accepts only the requested coarse journey observation in the database", async () => {
  const response = await observe(active, {
    referer: `${url}/private?q=hidden`,
    cookie: "auth=hidden",
  });
  expect(response.status).toBe(204);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  expect(rpc).toHaveBeenCalledWith("record_marketplace_journey", {
    p_surface: "rentals",
    p_kind: "active",
    p_bucket: "browser",
    p_value: 29,
  });
  expect(abortSignal).toHaveBeenCalledWith(expect.any(AbortSignal));
});

test.each([
  [journeyPreferenceHeader, ""],
  ["sec-gpc", "1"],
  ["dnt", "1"],
  ["cookie", "mitasafi_analytics=off"],
])("skips collection for privacy state %s", async (name, value) => {
  expect((await observe(active, { [name]: value })).status).toBe(204);
  expect(createAdminClient).not.toHaveBeenCalled();
});

test.each([
  { ...active, value: 31 },
  { ...active, value: 1.1 },
  { ...active, source_url: `${url}/private` },
  { ...active, surface: "dashboard" },
  { ...active, kind: "scroll", bucket: "99", value: 1 },
  { ...active, kind: "outbound", bucket: "other", value: 2 },
  { ...active, kind: "entry", bucket: "arbitrary_campaign", value: 1 },
  { ...active, kind: "transition", bucket: "/properties/secret", value: 1 },
])("rejects invalid values or unexpected fields %#", async (body) => {
  expect((await observe(body)).status).toBe(400);
  expect(createAdminClient).not.toHaveBeenCalled();
});

test("rejects cross-origin submissions and fails closed on a write error", async () => {
  expect(
    (await observe(active, { origin: "https://elsewhere.test" })).status,
  ).toBe(403);
  expect(createAdminClient).not.toHaveBeenCalled();
  abortSignal.mockResolvedValueOnce({
    error: { message: "private diagnostic" },
  });
  const response = await observe(active);
  expect(response.status).toBe(503);
  expect(await response.text()).toBe("");
});
