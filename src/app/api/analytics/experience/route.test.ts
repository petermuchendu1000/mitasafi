/** @jest-environment node */

import { journeyPreferenceHeader } from "@/lib/analytics/journey";
import { createAdminClient } from "@/lib/supabase/admin";
import { POST } from "./route";

jest.mock("server-only", () => ({}), { virtual: true });
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));

const origin = "https://example.test";
const vital = { surface: "services", metric: "lcp", bucket: "good" };
const abortSignal = jest.fn();
const rpc = jest.fn(() => ({ abortSignal }));

function observe(body: unknown, headers: Record<string, string> = {}) {
  return POST(
    new Request(`${origin}/api/analytics/experience`, {
      method: "POST",
      headers: {
        origin,
        "content-type": "application/json",
        [journeyPreferenceHeader]: "on",
        "user-agent":
          "Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) Mobile Safari/604.1",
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

test("stores ratings and the inferred device category without request metadata", async () => {
  const response = await observe(vital, {
    referer: `${origin}/private?q=fixture`,
    cookie: "auth=fixture",
  });
  expect(response.status).toBe(204);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(rpc).toHaveBeenCalledWith("record_marketplace_experience", {
    p_surface: "services",
    p_device: "tablet",
    p_metric: "lcp",
    p_bucket: "good",
  });
  expect(
    (
      await observe({
        surface: "services",
        metric: "script_error",
        bucket: "observed",
      })
    ).status,
  ).toBe(204);
});

test.each([
  { ...vital, bucket: "observed" },
  { ...vital, metric: "promise_rejection" },
  { ...vital, surface: "dashboard" },
  { ...vital, timing_ms: 1824 },
  { ...vital, error: "private detail" },
  { ...vital, device: "phone" },
])("rejects mismatched category and private fields %#", async (body) => {
  expect((await observe(body)).status).toBe(400);
  expect(createAdminClient).not.toHaveBeenCalled();
});

test.each([
  [journeyPreferenceHeader, ""],
  ["sec-gpc", "1"],
  ["dnt", "1"],
  ["cookie", "mitasafi_analytics=off"],
])("skips collection for privacy state %s", async (name, value) => {
  expect((await observe(vital, { [name]: value })).status).toBe(204);
  expect(createAdminClient).not.toHaveBeenCalled();
});

test("an outage emits only the rate-limited fixed failure status", async () => {
  const warning = jest.spyOn(console, "warn").mockImplementation(() => {});
  try {
    expect(
      (await observe(vital, { origin: "https://elsewhere.test" })).status,
    ).toBe(403);
    expect(createAdminClient).not.toHaveBeenCalled();
    abortSignal.mockResolvedValue({ error: { message: "private diagnostic" } });
    expect((await observe(vital)).status).toBe(503);
    const response = await observe(vital);
    expect(response.status).toBe(503);
    expect(await response.text()).toBe("");
    expect(warning).toHaveBeenCalledTimes(1);
    expect(warning).toHaveBeenCalledWith("[Marketplace measurement]", {
      source: "experience",
      reason: "write_failed",
    });
  } finally {
    warning.mockRestore();
  }
});
