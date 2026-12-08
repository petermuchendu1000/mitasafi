/** @jest-environment node */

import { createAdminClient } from "@/lib/supabase/admin";
import { authorizeCronRequest } from "@/lib/security/cron-auth";
import { POST } from "./route";

jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));
jest.mock("@/lib/security/cron-auth", () => ({
  authorizeCronRequest: jest.fn(),
}));

const rpc = jest.fn();
const request = () =>
  new Request("https://example.invalid/api/cron/rent-settlements", {
    method: "POST",
  });
const response = (data: unknown, error: unknown = null) => ({
  abortSignal: () => Promise.resolve({ data, error }),
});

beforeEach(() => {
  jest.resetAllMocks();
  jest
    .mocked(createAdminClient)
    .mockReturnValue({ rpc } as unknown as ReturnType<
      typeof createAdminClient
    >);
  jest
    .mocked(authorizeCronRequest)
    .mockReturnValue({ authorized: true, reason: "bearer-match" });
});

test("matches pending entries before writing any monthly snapshots and exposes only counts", async () => {
  rpc.mockReturnValueOnce(
    response({ checked: 25, matched: 10, remaining: false }),
  );
  rpc.mockReturnValueOnce(response({ closed: 2, remaining: true }));
  expect(await (await POST(request())).json()).toEqual({
    success: true,
    checked: 25,
    matched: 10,
    snapshotsSaved: 2,
    anotherBatchMayBeAvailable: true,
  });
  expect(rpc).toHaveBeenNthCalledWith(1, "reconcile_rent_settlement_entries", {
    p_limit: 100,
  });
  expect(rpc).toHaveBeenNthCalledWith(2, "close_rent_settlement_months", {
    p_limit: 25,
  });
});

test("requires cron authorization and skips close if reconciliation cannot be checked", async () => {
  jest
    .mocked(authorizeCronRequest)
    .mockReturnValueOnce({ authorized: false, reason: "bearer-mismatch" });
  expect((await POST(request())).status).toBe(401);
  expect(rpc).not.toHaveBeenCalled();
  rpc.mockReturnValueOnce(response(null, { message: "fixture outage" }));
  expect((await POST(request())).status).toBe(503);
  expect(rpc).toHaveBeenCalledTimes(1);
});
