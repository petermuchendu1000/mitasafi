/** @jest-environment node */

import { createAdminClient } from "@/lib/supabase/admin";
import { GET, POST } from "./route";

jest.mock("server-only", () => ({}), { virtual: true });
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));

const providerId = "00000000-0000-4000-8000-000000000002";
const origin = "https://marketplace.example.invalid";
const endpoint = `${origin}/api/social-click`;
const publishedUrl = "https://provider.example.invalid/services?listing=one";
const click = { provider_id: providerId, platform: "website" };
const maybeSingle = jest.fn();
const lookup = { eq: jest.fn(), abortSignal: jest.fn(() => ({ maybeSingle })) };
const insert = jest.fn(() => ({
  abortSignal: jest.fn().mockResolvedValue({ error: null }),
}));
const from = jest.fn((table: string) =>
  table === "service_providers"
    ? { select: jest.fn(() => lookup) }
    : { insert },
);

function send(
  body: unknown = click,
  extraHeaders: Record<string, string> = {},
) {
  return new Request(endpoint, {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json", origin, ...extraHeaders },
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  lookup.eq.mockReturnValue(lookup);
  maybeSingle.mockResolvedValue({
    data: { social_links: { website: publishedUrl } },
    error: null,
  });
  jest
    .mocked(createAdminClient)
    .mockReturnValue({ from } as unknown as ReturnType<
      typeof createAdminClient
    >);
});

test("retains provider click counts without identifying metadata or destination path", async () => {
  expect(
    (
      await POST(
        send(click, {
          referer: "https://example.invalid/private",
          "user-agent": "Private agent",
        }),
      )
    ).status,
  ).toBe(204);
  expect(lookup.eq).toHaveBeenCalledWith("account_status", "active");
  expect(insert).toHaveBeenCalledWith({
    ...click,
    destination_url: "https://provider.example.invalid",
  });
});

test("respects the measurement preference and rejects arbitrary URLs or tracking IDs", async () => {
  expect(
    (await POST(send(click, { cookie: "mitasafi_analytics=off" }))).status,
  ).toBe(204);
  expect(
    (await POST(send({ ...click, session_id: "some-session" }))).status,
  ).toBe(400);
  expect(
    (await POST(send({ ...click, url: "https://example.invalid" }))).status,
  ).toBe(400);
  expect(createAdminClient).not.toHaveBeenCalled();
});

test("legacy redirects resolve the provider's published link without tracking", async () => {
  const query = new URLSearchParams({
    ...click,
    url: "https://example.invalid",
  });
  const response = await GET(new Request(`${endpoint}?${query}`));

  expect(response.status).toBe(302);
  expect(response.headers.get("location")).toBe(publishedUrl);
  expect(response.headers.get("referrer-policy")).toBe("no-referrer");
  expect(insert).not.toHaveBeenCalled();
});
