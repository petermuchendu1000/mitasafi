/** @jest-environment node */

import { getCachedRoles, getCachedUser } from "@/lib/cache/queries";
import { rentalIncomeExportPath } from "@/lib/landlord/rental-income";
import { createAdminClient } from "@/lib/supabase/admin";
import { GET } from "./route";

jest.mock("@/lib/cache/queries", () => ({
  getCachedRoles: jest.fn(),
  getCachedUser: jest.fn(),
}));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));

const landlord = "40e257b2-3ac1-4f29-b324-5c9671af16f0";
const revision = "ae7c1752-54bd-4f9e-b00f-068e4309fcdc";
const propertyId = "4a551724-38fc-40d5-988e-4bd3ab534f1b";
const property = `building:${propertyId}`;
const rpc = jest.fn();
const abortSignal = jest.fn();
const report = {
  month: "2026-11-01",
  scope: null,
  count: 2,
  totals: {
    received: 15_523.66,
    palpluss: 14_523.41,
    ledger: 1_000.25,
    flagged: 1,
    excluded: 2,
    unresolved: 1,
  },
  properties: [
    {
      key: property,
      label: "Forest Court",
      received: 15_523.66,
      count: 2,
      flagged: 1,
    },
  ],
  rows: [
    {
      id: "4f3d8f0b-ead2-4765-80e2-3c106e15b048",
      received_on: "2026-11-23",
      period: "2026-09",
      property_label: "Forest Court, Block 2",
      unit_label: "A-4",
      amount: 14_523.41,
      source: "palpluss",
      currency_basis: "palpluss",
      needs_review: false,
      tenant_name: "Private Tenant",
      phone: "private-phone",
      receipt_code: "PRIVATE-RECEIPT",
    },
    {
      id: "5b30a3ee-3d6d-4807-b04f-d0eabb1e3567",
      received_on: "2026-11-29",
      period: null,
      property_label: "\t=1+1",
      unit_label: "＝2+2",
      amount: 1_000.25,
      source: "ledger",
      currency_basis: "legacy_unit",
      needs_review: true,
    },
  ],
};

function download(query = "month=2026-11") {
  return GET(
    new Request(`https://example.invalid${rentalIncomeExportPath}?${query}`),
  );
}

function setData(data: unknown, error: unknown = null) {
  abortSignal.mockResolvedValue({ data, error });
}

beforeEach(() => {
  jest.resetAllMocks();
  jest.useFakeTimers().setSystemTime(new Date("2026-11-30T21:10:00Z"));
  jest.mocked(getCachedUser).mockResolvedValue({
    user: { id: landlord },
    error: null,
  } as Awaited<ReturnType<typeof getCachedUser>>);
  jest.mocked(getCachedRoles).mockResolvedValue({
    roles: [{ role: "landlord", isVerified: false }],
    error: null,
  });
  jest
    .mocked(createAdminClient)
    .mockReturnValue({ rpc } as unknown as ReturnType<
      typeof createAdminClient
    >);
  rpc.mockReturnValue({ abortSignal });
  setData(report);
});

afterEach(() => jest.useRealTimers());

test("downloads the Nairobi cash-month worksheet with source evidence and without tenant fields or record IDs", async () => {
  const file = await download("month=2026-11&actor=untrusted");
  expect(file.status).toBe(200);
  expect(file.headers.get("cache-control")).toBe(
    "private, no-store, max-age=0",
  );
  expect(file.headers.get("content-type")).toBe("text/csv; charset=utf-8");
  expect(file.headers.get("content-disposition")).toBe(
    'attachment; filename="rent-received-2026-11.csv"',
  );
  expect(file.headers.get("x-content-type-options")).toBe("nosniff");
  expect(rpc).toHaveBeenCalledWith("export_landlord_erits_collections", {
    p_actor_id: landlord,
    p_month: "2026-11-01",
  });
  expect(abortSignal).toHaveBeenCalledWith(expect.any(AbortSignal));
  const csv = await file.text();
  expect(csv).toBe(
    "Received date (EAT),Rent month,Property,Unit,Rent received,Currency,Source,Currency evidence,Needs review\r\n" +
      '2026-11-23,2026-09,"Forest Court, Block 2",A-4,14523.41,KES,Verified Palpluss,Palpluss receipt,No\r\n' +
      "2026-11-29,,' =1+1,'＝2+2,1000.25,KES,Confirmed ledger entry,Legacy unit currency,Yes\r\n",
  );
  for (const sensitive of [
    "Private Tenant",
    "private-phone",
    "PRIVATE-RECEIPT",
    report.rows[0].id,
    propertyId,
  ]) {
    expect(csv).not.toContain(sensitive);
  }
});

test("uses the signed-in landlord and exact canonical property and Nairobi month", async () => {
  setData({
    ...report,
    month: "2026-12-01",
    scope: property,
    count: 0,
    rows: [],
  });
  const file = await download(
    `month=2026-12&property=${property.toUpperCase()}`,
  );
  expect(file.status).toBe(200);
  expect(rpc).toHaveBeenCalledWith("export_landlord_erits_collections", {
    p_actor_id: landlord,
    p_month: "2026-12-01",
    p_scope: property,
  });
  expect((await file.text()).split("\r\n").filter(Boolean)).toHaveLength(1);
});

test("downloads only the immutable reviewed revision and labels it in the filename", async () => {
  setData({ ...report, scope: property });
  const file = await download(`revision=${revision.toUpperCase()}`);
  expect(file.status).toBe(200);
  expect(file.headers.get("content-disposition")).toBe(
    'attachment; filename="rent-received-2026-11-reviewed-ae7c1752.csv"',
  );
  expect(rpc).toHaveBeenCalledTimes(1);
  expect(rpc).toHaveBeenCalledWith("export_landlord_erits_review", {
    p_actor_id: landlord,
    p_review_id: revision,
  });
  expect(await file.text()).toContain("Forest Court, Block 2");
});

test.each([
  "",
  "month=",
  "month=1999-12",
  "month=2027-01",
  "month=2026-11-01",
  "month=2026-11&month=2026-11",
  "month=2026-11&property=",
  `month=2026-11&property=tenant:${propertyId}`,
  `month=2026-11&property=${property}&property=${property}`,
  "revision=",
  "revision=invalid",
  `revision=${revision}&revision=${revision}`,
  `revision=${revision}&month=2026-11`,
  `revision=${revision}&property=${property}`,
])(
  "rejects invalid selections without access to the ledger (%s)",
  async (query) => {
    expect((await download(query)).status).toBe(400);
    expect(createAdminClient).not.toHaveBeenCalled();
  },
);

test("requires a signed-in landlord for current and immutable exports", async () => {
  jest
    .mocked(getCachedUser)
    .mockResolvedValueOnce({ user: null, error: "No session" });
  expect((await download()).status).toBe(401);
  jest.mocked(getCachedRoles).mockResolvedValueOnce({
    roles: [{ role: "service_provider", isVerified: true }],
    error: null,
  });
  expect((await download(`revision=${revision}`)).status).toBe(403);
  expect(rpc).not.toHaveBeenCalled();
});

test("does not leak a missing or unowned scope, query errors, or truncated/mismatched results", async () => {
  setData(null);
  expect((await download(`revision=${revision}`)).status).toBe(404);
  setData(null, { message: "internal detail" });
  const failure = await download();
  expect(failure.status).toBe(503);
  expect(await failure.text()).not.toContain("internal detail");
  setData({ too_large: true });
  expect((await download()).status).toBe(413);
  setData({ ...report, count: 3 });
  expect((await download()).status).toBe(503);
  setData({ ...report, month: "2026-10-01" });
  expect((await download()).status).toBe(503);
  setData({ ...report, scope: `unit:${propertyId}` });
  expect((await download(`month=2026-11&property=${property}`)).status).toBe(
    503,
  );
  setData({
    ...report,
    rows: [{ ...report.rows[0], received_on: "2026-10-01" }, report.rows[1]],
  });
  expect((await download()).status).toBe(503);
});
