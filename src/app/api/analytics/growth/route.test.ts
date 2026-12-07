/** @jest-environment node */

import { growthPreferenceHeader } from "@/lib/analytics/growth";
import { createAdminClient } from "@/lib/supabase/admin";
import { POST } from "./route";

jest.mock("server-only", () => ({}), { virtual: true });
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));

const origin = "https://example.test";
const arrival = { kind: "entry", bucket: "returning_browser" };
const abortSignal = jest.fn();
const rpc = jest.fn(() => ({ abortSignal }));

function observe(body: unknown, headers: Record<string, string> = {}) {
  return POST(
    new Request(`${origin}/api/analytics/growth`, {
      method: "POST",
      headers: {
        origin,
        "content-type": "application/json",
        [growthPreferenceHeader]: "on",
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

test.each([
  arrival,
  { kind: "campaign", bucket: "provider_recruitment" },
  { kind: "onboarding", bucket: "signup_code_sent" },
])("writes only valid aggregate categories", async ({ kind, bucket }) => {
  const response = await observe(
    { kind, bucket },
    { cookie: "auth=fixture", referer: `${origin}/private` },
  );
  expect(response.status).toBe(204);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(rpc).toHaveBeenCalledWith("record_marketplace_growth", {
    p_kind: kind,
    p_bucket: bucket,
  });
});

test.each([
  { kind: "entry", bucket: "signup_view" },
  { kind: "campaign", bucket: "arbitrary-campaign-string" },
  { ...arrival, browser_id: "fixture" },
  { ...arrival, phone: "fixture" },
])(
  "rejects mismatched categories, unapproved tags and added fields",
  async (body) => {
    expect((await observe(body)).status).toBe(400);
    expect(createAdminClient).not.toHaveBeenCalled();
  },
);

test.each([
  { [growthPreferenceHeader]: "", "X-MitaSafi-Journey": "on" },
  { "sec-gpc": "1" },
  { dnt: "1" },
  { cookie: "mitasafi_analytics=off" },
] as Record<string, string>[])(
  "honors browser privacy and requires Phase 5 opt-in",
  async (headers) => {
    expect((await observe(arrival, headers)).status).toBe(204);
    expect(createAdminClient).not.toHaveBeenCalled();
  },
);

test("rejects cross-origin traffic and returns a generic outage", async () => {
  expect(
    (await observe(arrival, { origin: "https://elsewhere.test" })).status,
  ).toBe(403);
  expect(createAdminClient).not.toHaveBeenCalled();
  abortSignal.mockResolvedValue({ error: { message: "private" } });
  const response = await observe(arrival);
  expect(response.status).toBe(503);
  expect(await response.text()).toBe("");
});
