/** @jest-environment node */

import { createAdminClient } from "@/lib/supabase/admin";
import { POST } from "./route";

jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));

const rpc = jest.fn();
const abortSignal = jest.fn();
const originalSecret = process.env.CRON_SECRET;
const secret = "synthetic-notice-retention-key";

function request(token?: string) {
  return new Request("https://example.test/api/cron/building-notice-retention?limit=5000", {
    method: "POST",
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  process.env.CRON_SECRET = secret;
  rpc.mockReturnValue({ abortSignal });
  jest.mocked(createAdminClient).mockReturnValue({ rpc } as never);
});

afterEach(() => {
  if (originalSecret === undefined) delete process.env.CRON_SECRET;
  else process.env.CRON_SECRET = originalSecret;
});

test("requires the cron credential", async () => {
  const result = await POST(request("wrong"));
  expect(result.status).toBe(401);
  expect(createAdminClient).not.toHaveBeenCalled();
});

test("uses an internal bound and returns only validated retention counts", async () => {
  abortSignal.mockResolvedValueOnce({
    data: { processed: 7, scrubbed: 5, deleted: 2, remaining: false, diagnostic: "private" },
  });

  const result = await POST(request(secret));

  expect(rpc).toHaveBeenCalledWith("prune_building_notices", { p_limit: 500 });
  expect(result.headers.get("Cache-Control")).toBe("no-store");
  expect(await result.json()).toEqual({ success: true, processed: 7, scrubbed: 5, deleted: 2, remaining: false });
});

test.each([
  { error: { message: "private" } },
  { data: { processed: 10, scrubbed: 2, deleted: 3, remaining: true } },
])("fails closed when the retention run is uncertain (%j)", async (data) => {
  abortSignal.mockResolvedValueOnce(data);

  const result = await POST(request(secret));
  expect(result.status).toBe(503);
  expect(await result.json()).toEqual({ success: false, code: "building_notice_retention_unavailable" });
});
