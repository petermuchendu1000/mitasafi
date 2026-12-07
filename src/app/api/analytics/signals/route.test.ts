/** @jest-environment node */

import { createAdminClient } from "@/lib/supabase/admin";
import { POST } from "./route";

jest.mock("server-only", () => ({}), { virtual: true });
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));

const origin = "http://127.0.0.1:4499";
const endpoint = "http://localhost:4499/api/analytics/signals";
const payload = { surface: "rentals", event: "search_empty" };
const abortSignal = jest.fn();
const rpc = jest.fn(() => ({ abortSignal }));

function signal(
  body: unknown = payload,
  extraHeaders: Record<string, string> = {},
) {
  return new Request(endpoint, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin,
      host: "127.0.0.1:4499",
      "sec-fetch-site": "same-origin",
      ...extraHeaders,
    },
    body: JSON.stringify(body),
  });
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

test("sends only the allowlisted event, surface and coarse device", async () => {
  const response = await POST(
    signal(payload, {
      referer: "https://example.invalid/private?token=hidden",
      cookie: "test-identity=hidden",
      "x-forwarded-for": "192.0.2.8",
      "user-agent":
        "Mozilla/5.0 (Linux; Android 16; Hidden Device Model) Mobile Safari/537.36",
    }),
  );

  expect(response.status).toBe(204);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  expect(rpc).toHaveBeenCalledWith("record_marketplace_signal", {
    p_surface: "rentals",
    p_event: "search_empty",
    p_device: "phone",
  });
  expect(rpc).toHaveBeenCalledTimes(1);
  expect(abortSignal).toHaveBeenCalledWith(expect.any(AbortSignal));
});

test.each([
  ["cookie", "another=1; mitasafi_analytics=off"],
  ["sec-gpc", "1"],
  ["dnt", "1"],
])("respects %s opt-out without database access", async (name, value) => {
  const response = await POST(signal(payload, { [name]: value }));

  expect(response.status).toBe(204);
  expect(createAdminClient).not.toHaveBeenCalled();
});

test.each([
  { ...payload, query: "Private search" },
  { ...payload, user_id: "private identifier" },
  { ...payload, privacy: "ignore" },
  { ...payload, device: "phone" },
  { ...payload, surface: "/dashboard/profile/other-user" },
  { surface: "home", event: "search_empty" },
  { ...payload, padding: "x".repeat(140) },
])("rejects an invalid aggregate or extra field", async (invalid) => {
  expect((await POST(signal(invalid))).status).toBe(400);
  expect(createAdminClient).not.toHaveBeenCalled();
});

test("rejects cross-origin or non-JSON requests", async () => {
  expect(
    (
      await POST(
        signal(payload, { origin: "https://elsewhere.example.invalid" }),
      )
    ).status,
  ).toBe(403);
  expect(
    (await POST(signal(payload, { "sec-fetch-site": "same-site" }))).status,
  ).toBe(403);
  expect(
    (await POST(signal(payload, { "content-type": "text/plain" }))).status,
  ).toBe(415);
  expect(createAdminClient).not.toHaveBeenCalled();
});

test("returns a generic status when a database counter fails", async () => {
  abortSignal.mockResolvedValue({
    error: { code: "XX000", message: "Private diagnostic" },
  });
  const result = await POST(signal());

  expect(result.status).toBe(503);
  expect(await result.text()).toBe("");
  expect(rpc).toHaveBeenCalledTimes(1);
});

test("preserves daily collection when the new RPC signature is unavailable", async () => {
  abortSignal.mockResolvedValueOnce({ error: { code: "PGRST202" } });

  expect((await POST(signal())).status).toBe(204);
  expect(rpc).toHaveBeenCalledTimes(2);
  expect(rpc).toHaveBeenLastCalledWith("record_marketplace_signal", {
    p_surface: "rentals",
    p_event: "search_empty",
  });
});
