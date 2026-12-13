/** @jest-environment node */

import { createAdminClient } from "@/lib/supabase/admin";
import { POST } from "./route";

jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));

const rpc = jest.fn();
const abortSignal = jest.fn();
const previousSecret = process.env.CRON_SECRET;
const secret = "synthetic-lease-message-key";

function request(token: string) {
  return new Request("https://example.test/api/cron/lease-message-retention?limit=2000", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  process.env.CRON_SECRET = secret;
  rpc.mockReturnValue({ abortSignal });
  jest.mocked(createAdminClient).mockReturnValue({ rpc } as never);
});

afterEach(() => {
  if (previousSecret === undefined) delete process.env.CRON_SECRET;
  else process.env.CRON_SECRET = previousSecret;
});

test("denies an unverified request before opening a database connection", async () => {
  const response = await POST(request("wrong"));
  expect(response.status).toBe(401);
  expect(createAdminClient).not.toHaveBeenCalled();
});

test("uses the internal cleanup bound and exposes only aggregate counts", async () => {
  abortSignal.mockResolvedValueOnce({ data: { processed: 3, scrubbed: 2, deleted: 1, remaining: true, body: "private" } });

  const response = await POST(request(secret));
  expect(rpc).toHaveBeenCalledWith("prune_lease_messages", { p_limit: 500 });
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  expect(await response.json()).toEqual({ success: true, processed: 3, scrubbed: 2, deleted: 1, remaining: true });
});

test("does not treat an invalid or partial upstream response as complete", async () => {
  abortSignal.mockResolvedValueOnce({ data: { processed: 4, scrubbed: 2, deleted: 1, remaining: false } });

  const response = await POST(request(secret));
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ success: false, code: "lease_message_retention_unavailable" });
});
