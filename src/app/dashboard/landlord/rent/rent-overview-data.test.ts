/** @jest-environment node */

import { loadRentOverview } from "./rent-overview-data";
import { createAdminClient } from "@/lib/supabase/admin";

jest.mock("server-only", () => ({}), { virtual: true });
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));

const landlord = "landlord-one";
const today = { year: 2026, month: 1, day: 8 };
const lease = {
  id: "lease-a",
  landlord_id: landlord,
  unit_id: "unit-a",
  tenant_id: "tenant-a",
  status: "active",
  start_date: "2025-08-01",
  end_date: null,
  terminated_at: null,
  monthly_rent: 100.25,
  rent_due_day: 5,
  grace_period_days: 0,
  deposit_amount: 150.5,
  deposit_status: "partially_refunded",
  deposit_refunded: 25.25,
};
const building = {
  id: "building-a",
  name: "Riverside Court",
  landlord_id: landlord,
};
const unit = {
  id: "unit-a",
  landlord_id: landlord,
  unit_number: "A2",
  building_id: building.id,
  currency: " kes ",
};
const tenant = {
  id: "tenant-a",
  created_by: landlord,
  full_name: "Marion A.",
  phone: null,
};
const payment = {
  id: "payment-a",
  lease_id: lease.id,
  amount: 20.05,
  status: "confirmed",
  payment_type: "rent",
  period_year: 2026,
  period_month: 1,
  payment_date: "2026-01-04",
};

type Row = { id: string } & Record<string, unknown>;
type Fixtures = Record<
  | "leases"
  | "units"
  | "tenants"
  | "buildings"
  | "payments"
  | "landlord_rent_billing"
  | "rent_credit_lots"
  | "rent_credit_applications"
  | "rent_bills",
  Row[]
>;
type Read = { table: keyof Fixtures; after: string | null; scope: string[] };

function fixture(
  overrides: Partial<Fixtures> = {},
  fail?: (read: Read) => boolean,
) {
  const tables: Fixtures = {
    leases: [lease],
    units: [unit],
    tenants: [tenant],
    buildings: [building],
    payments: [payment],
    landlord_rent_billing: [],
    rent_credit_lots: [],
    rent_credit_applications: [],
    rent_bills: [],
    ...overrides,
  };
  const reads: Read[] = [];
  const client = {
    from(table: keyof Fixtures) {
      const read: Read = { table, after: null, scope: [] };
      const filters: Array<(row: Row) => boolean> = [];
      const query = {
        select: () => query,
        eq(field: string, value: unknown) {
          read.scope.push(`${field}:${value}`);
          filters.push((row) => row[field] === value);
          return query;
        },
        in(field: string, values: unknown[]) {
          read.scope.push(`${field}:${values.join(",")}`);
          filters.push((row) => values.includes(row[field]));
          return query;
        },
        lte(field: string, cutoff: string) {
          filters.push((row) => String(row[field]) <= cutoff);
          return query;
        },
        lt(field: string, cutoff: string) {
          filters.push(
            (row) => Date.parse(String(row[field])) < Date.parse(cutoff),
          );
          return query;
        },
        gte(field: string, cutoff: string) {
          filters.push((row) => String(row[field]) >= cutoff);
          return query;
        },
        async maybeSingle() {
          reads.push(read);
          if (fail?.(read))
            return { data: null, error: { code: "fixture_failure" } };
          return {
            data:
              tables[table].find((row) =>
                filters.every((filter) => filter(row)),
              ) ?? null,
            error: null,
          };
        },
        or(condition: string) {
          const groups = Array.from(
            condition.matchAll(
              /and\(period_year\.eq\.(\d+),period_month\.in\.\(([\d,]+)\)\)/g,
            ),
          );
          expect(groups.length).toBeGreaterThan(0);
          filters.push(({ period_year, period_month }) =>
            groups.some(
              ([, year, months]) =>
                period_year === Number(year) &&
                months.split(",").map(Number).includes(Number(period_month)),
            ),
          );
          return query;
        },
        order(field: string, options: { ascending: boolean }) {
          expect({ field, ...options }).toEqual({
            field: table === "rent_credit_lots" ? "attempt_id" : "id",
            ascending: true,
          });
          return query;
        },
        limit: () => query,
        gt(field: string, saved: string) {
          expect(field).toBe(
            table === "rent_credit_lots" ? "attempt_id" : "id",
          );
          read.after = saved;
          filters.push((row) => String(row[field]) > saved);
          return query;
        },
        then(
          resolve: (value: {
            data: Row[] | null;
            error: object | null;
          }) => void,
        ) {
          reads.push(read);
          if (fail?.(read)) {
            resolve({ data: null, error: { code: "fixture_failure" } });
            return;
          }
          const data = tables[table]
            .filter((row) => filters.every((filter) => filter(row)))
            .sort((a, b) => a.id.localeCompare(b.id))
            .slice(0, 7);
          resolve({ data, error: null });
        },
      };
      return query;
    },
  } as unknown as Parameters<typeof loadRentOverview>[0];
  return { client, reads };
}

test("reads every capped page, credits only confirmed allocated rent, and marks partial rent late", async () => {
  const { client, reads } = fixture({
    payments: [
      ...Array.from({ length: 205 }, (_, i) => ({
        ...payment,
        id: `p-${String(i).padStart(3, "0")}`,
        amount: 0.1,
      })),
      { ...payment, id: "deposit", payment_type: "deposit", amount: 200 },
      { ...payment, id: "pending", status: "pending", amount: 200 },
      {
        ...payment,
        id: "future-receipt",
        payment_date: "2026-01-09",
        amount: 200,
      },
      { ...payment, id: "foreign", lease_id: "lease-foreign", amount: 300 },
      {
        ...payment,
        id: "separate-month",
        period_year: 2025,
        period_month: 12,
        amount: 130,
      },
      {
        ...payment,
        id: "outside-window",
        period_year: 2025,
        period_month: 7,
        amount: 99,
      },
    ],
    leases: [
      lease,
      { ...lease, id: "lease-foreign", landlord_id: "landlord-other" },
    ],
    tenants: [
      tenant,
      {
        ...tenant,
        created_by: "landlord-other",
        full_name: "Name outside portfolio",
      },
    ],
  });

  const report = await loadRentOverview(client, landlord, today);
  expect(report).toMatchObject({ asOf: "2026-01-08", periodLabel: "Jan 2026" });
  expect(report.rows).toEqual([
    expect.objectContaining({
      tenantName: tenant.full_name,
      currency: "KES",
      due: 100.25,
      paid: 20.5,
      balance: 79.75,
      status: "late",
      daysLate: 3,
      dueDate: "2026-01-05",
      graceEndsOn: "2026-01-05",
    }),
  ]);
  expect(report.history.map(({ key }) => key)).toEqual([
    "2025-08",
    "2025-09",
    "2025-10",
    "2025-11",
    "2025-12",
    "2026-01",
  ]);
  expect(report.history[4]).toMatchObject({
    expected: 100.25,
    collected: 100.25,
  });
  expect(report.history[5]).toMatchObject({
    expected: 100.25,
    collected: 20.5,
  });
  expect(report.deposits).toEqual([
    { buildingId: building.id, currency: "KES", amount: 125.25 },
  ]);
  expect(reads.filter(({ table }) => table === "payments")).toHaveLength(31);
  expect(reads.find(({ table }) => table === "tenants")?.scope).toContain(
    `created_by:${landlord}`,
  );
  for (const table of ["leases", "units", "buildings"])
    expect(reads.find((read) => read.table === table)?.scope).toContain(
      `landlord_id:${landlord}`,
    );
});

test("keeps current cash coverage, applied credit, and available and held lots separate", async () => {
  const bill = {
    id: "bill-current",
    landlord_id: landlord,
    lease_id: lease.id,
    unit_id: unit.id,
    tenant_id: tenant.id,
    period_start: "2026-01-01",
    amount: 100,
    currency: "KES",
    due_on: "2026-01-05",
    grace_ends_on: "2026-01-05",
  };
  const lot = {
    id: "attempt-a",
    attempt_id: "attempt-a",
    lease_id: lease.id,
    currency: "KES",
    amount: 60.12,
    available_at: "2026-01-07T21:00:00Z",
  };
  const rpc = jest.fn().mockResolvedValue({
    data: [
      { attempt_id: lot.id, is_held: false },
      { attempt_id: "attempt-b", is_held: true },
    ],
    error: null,
  });
  jest
    .mocked(createAdminClient)
    .mockReturnValue({ rpc } as unknown as ReturnType<
      typeof createAdminClient
    >);
  const { client, reads } = fixture({
    landlord_rent_billing: [
      {
        id: landlord,
        landlord_id: landlord,
        starts_on: "2025-12-01",
        activated_at: "2025-12-01T08:00:00Z",
      },
    ],
    rent_bills: [bill],
    rent_credit_lots: [
      lot,
      { ...lot, id: "attempt-b", attempt_id: "attempt-b", amount: 10 },
      {
        ...lot,
        id: "attempt-foreign",
        attempt_id: "attempt-foreign",
        lease_id: "another-lease",
      },
      {
        ...lot,
        id: "attempt-tomorrow",
        attempt_id: "attempt-tomorrow",
        available_at: "2026-01-08T21:00:00Z",
      },
    ],
    rent_credit_applications: [
      {
        id: "applied",
        credit_attempt_id: lot.id,
        target_bill_id: bill.id,
        amount: 40,
        applied_at: "2026-01-08T20:59:59Z",
      },
      {
        id: "tomorrow",
        credit_attempt_id: lot.id,
        target_bill_id: bill.id,
        amount: 20,
        applied_at: "2026-01-08T21:00:00Z",
      },
    ],
  });
  const report = await loadRentOverview(client, landlord, today);
  expect(report.rows[0]).toMatchObject({
    paid: 20.05,
    creditApplied: 40,
    balance: 39.95,
    availableCredit: 20.12,
    heldCredit: 10,
  });
  expect(report.history.at(-1)).toMatchObject({
    expected: 100,
    collected: 60.05,
  });
  expect(
    reads.find(({ table }) => table === "rent_credit_lots")?.scope,
  ).toEqual([`lease_id:${lease.id}`]);
  expect(rpc).toHaveBeenCalledWith("get_landlord_rent_credit_holds", {
    p_actor_id: landlord,
    p_attempt_ids: [lot.id, "attempt-b"],
  });
  rpc.mockResolvedValueOnce({ data: [], error: null });
  await expect(loadRentOverview(client, landlord, today)).rejects.toThrow(
    "Rent credit availability is incomplete",
  );
});

test("separates currencies, signed future rent, ended tenancies, and unsigned leases", async () => {
  const { client } = fixture({
    leases: [
      lease,
      {
        ...lease,
        id: "lease-upcoming",
        unit_id: "unit-usd",
        start_date: "2026-01-20",
        deposit_status: "pending",
      },
      {
        ...lease,
        id: "lease-closed",
        unit_id: "unit-usd",
        status: "terminated",
        end_date: "2026-07-01",
        terminated_at: "2025-12-31T21:30:00Z",
      },
      {
        ...lease,
        id: "lease-old",
        unit_id: "unit-usd",
        status: "terminated",
        end_date: "2026-07-01",
        terminated_at: "2025-12-01T12:00:00Z",
      },
      {
        ...lease,
        id: "lease-unsigned",
        unit_id: "unit-usd",
        status: "pending_signature",
      },
      { ...lease, id: "lease-next-month", start_date: "2026-02-01" },
      {
        ...lease,
        id: "lease-unknown-currency",
        unit_id: "unit-unknown",
        rent_due_day: 7,
        grace_period_days: 3,
      },
    ],
    units: [
      unit,
      { ...unit, id: "unit-usd", currency: "USD" },
      { ...unit, id: "unit-unknown", currency: null },
    ],
    payments: [
      { ...payment, id: "current-extra", amount: 150 },
      {
        ...payment,
        id: "closed-paid",
        lease_id: "lease-closed",
        amount: 100.25,
      },
      {
        ...payment,
        id: "historic-paid",
        lease_id: "lease-old",
        amount: 65,
        period_year: 2025,
        period_month: 12,
      },
      {
        ...payment,
        id: "unknown-currency",
        lease_id: "lease-unknown-currency",
        amount: 11,
      },
    ],
  });
  const report = await loadRentOverview(client, landlord, today);
  const byId = new Map(report.rows.map((row) => [row.leaseId, row]));
  expect([...byId.keys()].sort()).toEqual([
    "lease-a",
    "lease-closed",
    "lease-unknown-currency",
    "lease-upcoming",
  ]);
  expect(byId.get("lease-a")).toMatchObject({
    paid: 150,
    balance: 0,
    status: "paid",
  });
  expect(byId.get("lease-closed")).toMatchObject({
    leaseEnded: true,
    status: "paid",
  });
  expect(byId.get("lease-upcoming")).toMatchObject({
    status: "upcoming",
    dueDate: "2026-01-20",
    currency: "USD",
  });
  expect(byId.get("lease-unknown-currency")).toMatchObject({
    currency: null,
    status: "partial",
    graceEndsOn: "2026-01-10",
    daysLate: 0,
  });
  expect(report.history.filter(({ key }) => key === "2026-01")).toMatchObject([
    { currency: "KES", expected: 100.25, collected: 100.25 },
    { currency: "USD", expected: 200.5, collected: 100.25 },
  ]);
  expect(
    report.history.find(
      ({ key, currency }) => key === "2025-12" && currency === "USD",
    ),
  ).toMatchObject({ expected: 200.5, collected: 65 });
  expect(report.deposits).toHaveLength(2);
});

test("a failed later page cannot become a partial report or false zero totals", async () => {
  const { client } = fixture(
    {},
    ({ table, after }) => table === "payments" && after !== null,
  );
  await expect(loadRentOverview(client, landlord, today)).rejects.toThrow(
    "Could not read all rent overview payments",
  );
  await expect(
    loadRentOverview(fixture({ leases: [] }).client, landlord, today),
  ).resolves.toMatchObject({ rows: [], history: [], deposits: [] });
});

test("uses each issued amount and due date even after lease changes, and skips unissued charges at cutover", async () => {
  const snapshot = {
    id: "bill-a",
    landlord_id: landlord,
    lease_id: lease.id,
    tenant_id: tenant.id,
    unit_id: unit.id,
    period_start: "2026-01-01",
    amount: 140.5,
    currency: "KES",
    due_on: "2026-01-03",
    grace_ends_on: "2026-01-06",
  };
  const { client, reads } = fixture({
    units: [
      { ...unit, currency: "USD" },
      { ...unit, id: "unit-unknown", currency: null },
    ],
    leases: [
      {
        ...lease,
        start_date: "2026-02-01",
        monthly_rent: 500,
        status: "draft",
      },
      { ...lease, id: "unissued", tenant_id: "other-tenant" },
      { ...lease, id: "currency-missing", unit_id: "unit-unknown" },
      { ...lease, id: "renewed-same-month" },
      { ...lease, id: "future-within-current-month", start_date: "2026-01-20" },
      { ...lease, id: "unscheduled-free-rent", monthly_rent: 0 },
      { ...lease, id: "previous-month-expiry", end_date: "2025-12-31" },
      {
        ...lease,
        id: "ended-before-activation",
        tenant_id: "other-tenant",
        end_date: "2026-01-03",
      },
    ],
    landlord_rent_billing: [
      {
        id: landlord,
        landlord_id: landlord,
        starts_on: "2026-01-01",
        activated_at: "2026-01-03T21:30:00Z",
      },
    ],
    rent_bills: [
      snapshot,
      {
        ...snapshot,
        id: "bill-foreign",
        landlord_id: "another-owner",
        amount: 99_999,
      },
    ],
  });
  const report = await loadRentOverview(client, landlord, today);
  expect(report.billingStartsOn).toBe("2026-01-01");
  expect(report.unissuedCurrentBills).toBe(2);
  expect(report.rows).toEqual([
    expect.objectContaining({
      billId: "bill-a",
      due: 140.5,
      paid: 20.05,
      balance: 120.45,
      currency: "KES",
      dueDate: "2026-01-03",
      graceEndsOn: "2026-01-06",
      daysLate: 2,
    }),
  ]);
  expect(report.history).toContainEqual(
    expect.objectContaining({
      key: "2026-01",
      currency: "KES",
      expected: 140.5,
      collected: 20.05,
    }),
  );
  expect(reads.find(({ table }) => table === "rent_bills")?.scope).toContain(
    `landlord_id:${landlord}`,
  );
});
