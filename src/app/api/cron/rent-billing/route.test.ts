/** @jest-environment node */

import { createAdminClient } from "@/lib/supabase/admin";
import { POST } from "./route";

jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));

const originalEnvironment = process.env;
const mockRpc = jest.fn();
const mockResult = jest.fn();

function request(bearer?: string) {
  return new Request("https://example.invalid/api/cron/rent-billing", {
    method: "POST",
    headers: bearer ? { Authorization: `Bearer ${bearer}` } : {},
  });
}

beforeEach(() => {
  process.env = { ...originalEnvironment, CRON_SECRET: "billing-fixture" };
  jest.clearAllMocks();
  mockRpc.mockReturnValue({ abortSignal: mockResult });
  jest
    .mocked(createAdminClient)
    .mockReturnValue({ rpc: mockRpc } as unknown as ReturnType<
      typeof createAdminClient
    >);
});

afterEach(() => {
  process.env = originalEnvironment;
});

test("requires cron authorization before the privileged client can issue bills", async () => {
  expect((await POST(request())).status).toBe(401);
  expect((await POST(request("wrong"))).status).toBe(401);
  expect(createAdminClient).not.toHaveBeenCalled();
});

test("returns only aggregate issuance counts and a bounded backlog signal", async () => {
  mockResult.mockResolvedValue({
    data: { issued: 95, scanned: 100, remaining: true, internal: "ignored" },
    error: null,
  });
  const response = await POST(request("billing-fixture"));
  expect(response.status).toBe(200);
  expect(mockRpc).toHaveBeenCalledWith("issue_due_rent_bills", {
    p_limit: 100,
  });
  expect(await response.json()).toEqual({
    success: true,
    issued: 95,
    scanned: 100,
    anotherBatchMayBeAvailable: true,
  });
});

test("a storage error or unexpected result is retryable without exposing details", async () => {
  mockResult
    .mockResolvedValueOnce({ data: null, error: { message: "internal" } })
    .mockResolvedValueOnce({
      data: { issued: 110, scanned: 110, remaining: false },
      error: null,
    });
  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await POST(request("billing-fixture"));
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      success: false,
      error: "Couldn’t issue rent bills.",
    });
  }
});
