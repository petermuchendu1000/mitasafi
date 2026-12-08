/** @jest-environment node */

import { getCachedRoles, getCachedUser } from "@/lib/cache/queries";
import { createAdminClient } from "@/lib/supabase/admin";
import { GET } from "./route";

jest.mock("@/lib/cache/queries", () => ({
  getCachedRoles: jest.fn(),
  getCachedUser: jest.fn(),
}));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));

const landlord = "40e257b2-3ac1-4f29-b324-5c9671af16f0";
const receipt = {
  record_id: "4f3d8f0b-ead2-4765-80e2-3c106e15b048",
  record_type: "payment",
  activity_on: "2026-10-30",
  paid_on: "2026-10-30",
  rent_month: "2026-09",
  receipt: "STMTAB1234",
  amount: 1200.51,
  currency: "KES",
  source_kind: null,
  bank_posted_on: "2026-11-01",
  paybill_posted_on: null,
  status: "confirmed",
};
const posted = {
  ...receipt,
  record_id: "c960b43e-2961-4ad6-b740-1fc0e7a441ed",
  record_type: "statement_entry",
  activity_on: "2026-10-30",
  paid_on: null,
  rent_month: null,
  receipt: null,
  source_kind: "bank",
  bank_posted_on: "2026-10-30",
  status: "unmatched_receipt",
};
const rpc = jest.fn();

function setResult(data: unknown, error: unknown = null) {
  rpc.mockReturnValue({ abortSignal: () => Promise.resolve({ data, error }) });
}

function download(query = "month=2026-10") {
  return GET(
    new Request(
      `https://example.invalid/dashboard/landlord/reconcile/settlements/export?${query}`,
    ),
  );
}

beforeEach(() => {
  jest.resetAllMocks();
  jest.useFakeTimers().setSystemTime(new Date("2026-12-08T10:00:00Z"));
  jest
    .mocked(getCachedUser)
    .mockResolvedValue({ user: { id: landlord }, error: null } as Awaited<
      ReturnType<typeof getCachedUser>
    >);
  jest.mocked(getCachedRoles).mockResolvedValue({
    roles: [{ role: "landlord", isVerified: false }],
    error: null,
  });
  jest
    .mocked(createAdminClient)
    .mockReturnValue({ rpc } as unknown as ReturnType<
      typeof createAdminClient
    >);
  setResult({
    month: "2026-10-01",
    rows: [{ ...receipt, privateAccount: "private-destination" }, posted],
  });
});

afterEach(() => jest.useRealTimers());

test("exports cash and independent statement dates with receipt IDs only for scoped matches", async () => {
  const file = await download("month=2026-10&landlord=foreign");
  expect(file.status).toBe(200);
  expect(file.headers.get("cache-control")).toMatch(/private, no-store/);
  expect(file.headers.get("content-disposition")).toContain(
    "mitasafi-rent-settlements-2026-10.csv",
  );
  expect(rpc).toHaveBeenCalledWith("export_landlord_rent_settlements", {
    p_actor_id: landlord,
    p_month: "2026-10-01",
  });
  const csv = await file.text();
  expect(csv).toContain(
    "2026-10-30,2026-10-30,2026-09,STMTAB1234,1200.51,KES,,2026-11-01,,confirmed",
  );
  expect(csv).toContain(
    "2026-10-30,,,,1200.51,KES,bank,2026-10-30,,unmatched_receipt",
  );
  expect(csv).not.toContain("private-destination");
});

test("rejects future months, ambiguous query and non-landlords before reading financial data", async () => {
  expect((await download("month=2027-01")).status).toBe(400);
  expect((await download("month=2026-09&month=2026-10")).status).toBe(400);
  jest.mocked(getCachedRoles).mockResolvedValueOnce({
    roles: [{ role: "service_provider", isVerified: false }],
    error: null,
  });
  expect((await download()).status).toBe(403);
  expect(rpc).not.toHaveBeenCalled();
});

test("reports unavailable or oversized exports without returning a partial CSV", async () => {
  setResult({ too_large: true });
  expect((await download()).status).toBe(413);
  setResult({ month: "2026-09-01", rows: [] });
  expect((await download()).status).toBe(503);
});
