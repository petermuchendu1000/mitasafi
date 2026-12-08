/** @jest-environment node */

import { POST } from "./route";

const mockAbortSignal = jest.fn();
const mockRpc = jest.fn();
jest.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ rpc: mockRpc }),
}));

const billingToken = "fixture-cron-token";
const originalSecret = process.env.CRON_SECRET;
const request = (token?: string) =>
  new Request("https://example.test/api/cron/utility-billing", {
    method: "POST",
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });

beforeEach(() => {
  process.env.CRON_SECRET = billingToken;
  mockRpc.mockReset().mockReturnValue({ abortSignal: mockAbortSignal });
  mockAbortSignal.mockReset();
});

afterAll(() => {
  if (originalSecret === undefined) delete process.env.CRON_SECRET;
  else process.env.CRON_SECRET = originalSecret;
});

test("rejects unauthenticated, bad-token and missing-secret requests before touching billing", async () => {
  expect((await POST(request())).status).toBe(401);
  expect((await POST(request("wrong"))).status).toBe(401);
  delete process.env.CRON_SECRET;
  expect((await POST(request(billingToken))).status).toBe(401);
  expect(mockRpc).not.toHaveBeenCalled();
});

test("runs a bounded billing batch with the correct token", async () => {
  mockAbortSignal.mockResolvedValue({
    data: { issued: 48, processed: 50, remaining: true },
    error: null,
  });
  const response = await POST(request(billingToken));
  expect(response.status).toBe(200);
  await expect(response.json()).resolves.toEqual({
    success: true,
    issued: 48,
    processed: 50,
    remaining: true,
  });
  expect(mockRpc).toHaveBeenCalledWith("issue_due_utility_invoices", {
    p_limit: 50,
  });
});

test("returns a retryable status on worker failure or inconsistent counts", async () => {
  mockAbortSignal
    .mockResolvedValueOnce({
      data: null,
      error: { message: "fixture failure" },
    })
    .mockResolvedValueOnce({
      data: { issued: 2, processed: 1, remaining: false },
      error: null,
    });
  expect((await POST(request(billingToken))).status).toBe(503);
  expect((await POST(request(billingToken))).status).toBe(503);
});
