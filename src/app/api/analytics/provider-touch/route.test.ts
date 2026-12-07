/** @jest-environment node */

import { createAdminClient } from "@/lib/supabase/admin";
import { POST } from "./route";

jest.mock("server-only", () => ({}), { virtual: true });
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));

const providerId = "ee116dc0-6cf7-4b15-9a98-a5062da86149";
const origin = "https://example.test";
const metric = "profile_view";
const abortSignal = jest.fn();
const rpc = jest.fn(() => ({ abortSignal }));

function observe(body: unknown, extra: Record<string, string> = {}) {
  return POST(
    new Request(`${origin}/api/analytics/provider-touch`, {
      method: "POST",
      headers: { origin, "content-type": "application/json", ...extra },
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
  abortSignal.mockResolvedValue({ data: true, error: null });
});

test("records only the public provider and eligible signal", async () => {
  const response = await observe(
    { providerId, metric },
    { cookie: "auth=fixture", referer: `${origin}/private` },
  );
  expect(response.status).toBe(204);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(rpc).toHaveBeenCalledWith("record_provider_marketplace_touch", {
    p_provider_id: providerId,
    p_metric: metric,
  });
});

test.each([
  { providerId, metric: "message_content" },
  { providerId: "private-location", metric },
  { providerId, metric, telephone: "fixture" },
  { providerId, metric, viewer: "fixture" },
])("rejects unsupported labels and extra data %#", async (body) => {
  expect((await observe(body)).status).toBe(400);
  expect(createAdminClient).not.toHaveBeenCalled();
});

test.each([
  ["sec-gpc", "1"],
  ["dnt", "1"],
  ["cookie", "mitasafi_analytics=off"],
])("respects measurement controls for %s", async (name, value) => {
  expect(
    (await observe({ providerId, metric }, { [name]: value })).status,
  ).toBe(204);
  expect(createAdminClient).not.toHaveBeenCalled();
});

test("rejects other origins and treats an unpublished provider like a counted provider", async () => {
  expect(
    (
      await observe(
        { providerId, metric },
        { origin: "https://elsewhere.test" },
      )
    ).status,
  ).toBe(403);
  expect(createAdminClient).not.toHaveBeenCalled();
  abortSignal.mockResolvedValueOnce({ data: false, error: null });
  expect((await observe({ providerId, metric })).status).toBe(204);
});
