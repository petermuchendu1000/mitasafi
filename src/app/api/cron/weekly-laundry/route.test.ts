/** @jest-environment node */

import { createAdminClient } from "@/lib/supabase/admin";
import { POST } from "./route";

jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));

const bearer = "test-weekly-laundry-cron";
const runBatch = jest.fn();
const abortSignal = jest.fn();

function request(token?: string) {
  return new Request("https://example.test/api/cron/weekly-laundry?limit=5000", {
    method: "POST",
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
}

beforeEach(() => {
  jest.resetAllMocks();
  jest.replaceProperty(process, "env", {
    ...process.env,
    CRON_SECRET: bearer,
    WEEKLY_LAUNDRY_ENABLED: "true",
  });
  runBatch.mockReturnValue({ abortSignal });
  jest.mocked(createAdminClient).mockReturnValue({ rpc: runBatch } as unknown as
    ReturnType<typeof createAdminClient>);
});

afterEach(() => jest.restoreAllMocks());

it("rejects missing credentials even when generation is enabled", async () => {
  expect((await POST(request())).status).toBe(401);
  expect((await POST(request("other-token"))).status).toBe(401);
  delete process.env.CRON_SECRET;
  expect((await POST(request(bearer))).status).toBe(401);
  expect(runBatch).not.toHaveBeenCalled();
});

it("pauses generation before reaching storage when the feature is disabled", async () => {
  delete process.env.WEEKLY_LAUNDRY_ENABLED;
  const response = await POST(request(bearer));
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ success: false, code: "weekly_laundry_paused" });
  expect(runBatch).not.toHaveBeenCalled();
});

it("ignores caller batch limits and returns aggregate receipts only", async () => {
  abortSignal.mockResolvedValue({
    data: { processed: 2, generated: 1, skipped: 1, remaining: true, customer_id: "internal-fixture" },
    error: null,
  });
  const response = await POST(request(bearer));
  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  expect(await response.json()).toEqual({ success: true, processed: 2, generated: 1, skipped: 1, remaining: true });
  expect(runBatch).toHaveBeenCalledWith("generate_due_weekly_household_laundry", { p_limit: 25 });
  expect(abortSignal).toHaveBeenCalledWith(expect.any(AbortSignal));
});

it.each([
  { data: null, error: { message: "Private details from the database" } },
  { data: { processed: 2, generated: 1, skipped: 0, remaining: false }, error: null },
])("reports an unhealthy run without returning internal details", async (result) => {
  abortSignal.mockResolvedValue(result);
  const response = await POST(request(bearer));
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ success: false, code: "weekly_laundry_unavailable" });
});
