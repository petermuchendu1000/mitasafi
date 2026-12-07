/** @jest-environment node */

import { rentalTouchMetrics } from "@/lib/analytics/rental-touch";
import { createAdminClient } from "@/lib/supabase/admin";
import { POST } from "./route";

jest.mock("server-only", () => ({}), { virtual: true });
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));

const listingId = "ee116dc0-6cf7-4b15-9a98-a5062da86149";
const origin = "https://example.test";
const activity = { listingId, metric: "listing_view" };
const abortSignal = jest.fn();
const rpc = jest.fn(() => ({ abortSignal }));

function observe(body: unknown, extra: Record<string, string> = {}) {
  return POST(
    new Request(`${origin}/api/analytics/rental-touch`, {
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

test.each(rentalTouchMetrics)(
  "records the approved %s signal and public listing ID",
  async (metric) => {
    const response = await observe(
      { listingId, metric },
      {
        cookie: "auth=fixture",
        referer: `${origin}/private`,
      },
    );

    expect(response.status).toBe(204);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(rpc).toHaveBeenCalledWith("record_rental_marketplace_touch", {
      p_listing_id: listingId,
      p_metric: metric,
    });
    expect(abortSignal).toHaveBeenCalledWith(expect.any(AbortSignal));
  },
);

test.each([
  { listingId, metric: "lease_signed" },
  { ...activity, listingId: "private-address" },
  { ...activity, telephone: "fixture" },
  { ...activity, tenant: "fixture" },
  { ...activity, message: "x".repeat(1_000) },
])("rejects unsupported or excess fields %#", async (body) => {
  expect((await observe(body)).status).toBe(400);
  expect(createAdminClient).not.toHaveBeenCalled();
});

test.each([
  ["sec-gpc", "1"],
  ["dnt", "1"],
  ["cookie", "mitasafi_analytics=off"],
])("respects the %s measurement control", async (name, value) => {
  expect((await observe(activity, { [name]: value })).status).toBe(204);
  expect(createAdminClient).not.toHaveBeenCalled();
});

test("requires a same-origin JSON request and does not disclose unpublished listings", async () => {
  expect(
    (await observe(activity, { origin: "https://elsewhere.test" })).status,
  ).toBe(403);
  expect(
    (await observe(activity, { "sec-fetch-site": "same-site" })).status,
  ).toBe(403);
  expect(
    (await observe(activity, { "content-type": "text/plain" })).status,
  ).toBe(415);
  expect(createAdminClient).not.toHaveBeenCalled();

  abortSignal.mockResolvedValueOnce({ data: false, error: null });
  expect((await observe(activity)).status).toBe(204);
});

test("reports a write failure without retaining the request or backend details", async () => {
  const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
  try {
    abortSignal.mockResolvedValueOnce({
      data: null,
      error: { message: "internal fixture" },
    });
    const response = await observe(activity);
    expect(response.status).toBe(503);
    expect(await response.text()).toBe("");
    expect(warn.mock.calls).toEqual([
      [
        "[Marketplace measurement]",
        {
          source: "rental_touch",
          reason: "write_failed",
        },
      ],
    ]);
  } finally {
    warn.mockRestore();
  }
});
