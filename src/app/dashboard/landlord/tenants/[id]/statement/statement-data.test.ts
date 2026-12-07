/** @jest-environment node */

import { loadLeaseStatements } from "./statement-data";

jest.mock("server-only", () => ({}), { virtual: true });

const today = { year: 2026, month: 12, day: 7 };
const lease = {
  id: "lease-a",
  tenant_id: "tenant-a",
  landlord_id: "owner-a",
  unit_id: "unit-a",
  start_date: "2026-07-01",
  end_date: null,
  terminated_at: null,
  monthly_rent: 4000,
  rent_due_day: 5,
  grace_period_days: 0,
  deposit_amount: 4000,
  deposit_status: "partially_refunded",
  deposit_refunded: 1000,
  status: "active",
};
const unit = {
  id: "unit-a",
  unit_number: "A1",
  building_id: "building-a",
  landlord_id: "owner-a",
  currency: " usd ",
};
const building = {
  id: "building-a",
  name: "Acacia Court",
  landlord_id: "owner-a",
};

const payment = {
  id: "payment-000",
  lease_id: lease.id,
  amount: 10,
  payment_type: "rent",
  status: "confirmed",
  period_year: 2026,
  period_month: 12,
  payment_date: "2026-12-02",
  payment_method: "mpesa",
  reference_number: null,
  mpesa_receipt: null,
};

type Fixture = { id: string } & Record<string, unknown>;
type Tables = Record<
  | "leases"
  | "units"
  | "buildings"
  | "payments"
  | "landlord_rent_billing"
  | "rent_credit_lots"
  | "rent_credit_applications"
  | "rent_bills",
  Fixture[]
>;
type QueryLog = {
  table: string;
  filters: [string, unknown][];
  after: string | null;
};

function fixture(
  overrides: Partial<Tables> = {},
  fail?: (log: QueryLog) => boolean,
) {
  const tables: Tables = {
    leases: [lease],
    units: [unit],
    buildings: [building],
    payments: [payment],
    landlord_rent_billing: [],
    rent_credit_lots: [],
    rent_credit_applications: [],
    rent_bills: [],
    ...overrides,
  };
  const calls: QueryLog[] = [];
  const supabase = {
    from(table: keyof Tables) {
      const log: QueryLog = { table, filters: [], after: null };
      const query = {
        select: () => query,
        eq(field: string, value: unknown) {
          log.filters.push([field, value]);
          return query;
        },
        in(field: string, values: unknown[]) {
          log.filters.push([field, values]);
          return query;
        },
        lt: () => query,
        order(field: string, options: { ascending: boolean }) {
          expect({ field, ...options }).toEqual({
            field: table === "rent_credit_lots" ? "attempt_id" : "id",
            ascending: true,
          });
          return query;
        },
        limit: () => query,
        gt(field: string, after: string) {
          expect(field).toBe("id");
          log.after = after;
          return query;
        },
        async maybeSingle() {
          calls.push(log);
          if (fail?.(log))
            return { data: null, error: { code: "fixture_unavailable" } };
          return {
            data:
              tables[table].find((row) =>
                log.filters.every(([field, value]) => row[field] === value),
              ) ?? null,
            error: null,
          };
        },
        then(
          resolve: (result: {
            data: Fixture[] | null;
            error: object | null;
          }) => void,
        ) {
          calls.push(log);
          if (fail?.(log)) {
            resolve({ data: null, error: { code: "fixture_unavailable" } });
            return;
          }
          const data = tables[table]
            .filter((row) => !log.after || row.id > log.after)
            .filter((row) =>
              log.filters.every(([field, value]) =>
                Array.isArray(value)
                  ? value.includes(row[field])
                  : row[field] === value,
              ),
            )
            .sort((a, b) => a.id.localeCompare(b.id))
            // Deliberately below the app's requested limit, as a REST row cap could be.
            .slice(0, 7);
          resolve({ data, error: null });
        },
      };
      return query;
    },
  } as unknown as Parameters<typeof loadLeaseStatements>[0];
  return { supabase, calls };
}

test("loads only rent bills for the selected landlord and tenant and refuses incomplete invoice data", async () => {
  const bill = {
    id: "bill-a",
    landlord_id: "owner-a",
    tenant_id: "tenant-a",
    lease_id: lease.id,
    period_start: "2026-12-01",
    amount: 6000.25,
    currency: "KES",
    due_on: "2026-12-05",
    grace_ends_on: "2026-12-10",
  };
  const overrides = {
    landlord_rent_billing: [
      { id: "owner-a", landlord_id: "owner-a", starts_on: "2026-12-01" },
    ],
    rent_bills: [
      bill,
      { ...bill, id: "bill-neighbor", tenant_id: "tenant-b" },
      { ...bill, id: "bill-other-owner", landlord_id: "owner-b" },
    ],
  };
  const { supabase, calls } = fixture(overrides);
  const [entry] = await loadLeaseStatements(
    supabase,
    "tenant-a",
    "owner-a",
    today,
  );
  expect(entry.statement.issuedBalances).toEqual([
    {
      currency: "KES",
      totalRent: 6000.25,
      paid: 10,
      remaining: 5990.25,
      credit: 0,
      creditApplied: 0,
    },
  ]);
  expect(entry.statement.lines).toEqual([
    expect.objectContaining({ billId: "bill-a", currency: "KES" }),
  ]);
  expect(calls.find(({ table }) => table === "rent_bills")?.filters).toEqual([
    ["landlord_id", "owner-a"],
    ["tenant_id", "tenant-a"],
    ["lease_id", [lease.id]],
  ]);

  const failed = fixture(
    overrides,
    ({ table, after }) => table === "rent_bills" && after !== null,
  );
  await expect(
    loadLeaseStatements(failed.supabase, "tenant-a", "owner-a", today),
  ).rejects.toThrow("Could not read all statement rent bills.");
});

test("reads all capped pages and includes only this landlord's leases and rent receipts", async () => {
  const paid = Array.from({ length: 205 }, (_, index) => ({
    ...payment,
    id: `payment-${String(index).padStart(3, "0")}`,
  }));
  const foreign = { ...lease, id: "lease-other", landlord_id: "owner-b" };
  const unrelated = { ...lease, id: "lease-neighbor", tenant_id: "tenant-b" };
  const { supabase, calls } = fixture({
    leases: [lease, foreign, unrelated],
    payments: [
      ...paid,
      {
        ...payment,
        id: "payment-foreign",
        lease_id: foreign.id,
        amount: 96000,
      },
    ],
  });

  const result = await loadLeaseStatements(
    supabase,
    "tenant-a",
    "owner-a",
    today,
  );
  expect(result).toHaveLength(1);
  expect(result[0]).toMatchObject({
    lease: { id: lease.id, unit_label: "A1", building_label: "Acacia Court" },
    currency: "USD",
    depositStatus: "partially_refunded",
    depositRefunded: 1000,
    statement: { totalPaid: 2050, closingBalance: 1950 },
  });
  expect(calls.find(({ table }) => table === "leases")?.filters).toEqual([
    ["tenant_id", "tenant-a"],
    ["landlord_id", "owner-a"],
  ]);
  const paymentCalls = calls.filter(({ table }) => table === "payments");
  expect(paymentCalls).toHaveLength(31);
  expect(paymentCalls[1]).toMatchObject({
    after: "payment-006",
    filters: [["lease_id", [lease.id]]],
  });
  for (const table of ["units", "buildings"])
    expect(calls.find((call) => call.table === table)?.filters).toContainEqual([
      "landlord_id",
      "owner-a",
    ]);
});

test("a later payment page failure cannot yield a partial statement", async () => {
  const { supabase } = fixture(
    {},
    ({ table, after }) => table === "payments" && Boolean(after),
  );
  await expect(
    loadLeaseStatements(supabase, "tenant-a", "owner-a", today),
  ).rejects.toThrow("Could not read all statement payments.");
});

test("distinguishes an empty lease history from missing authorized property data", async () => {
  await expect(
    loadLeaseStatements(
      fixture({ leases: [] }).supabase,
      "tenant-a",
      "owner-a",
      today,
    ),
  ).resolves.toEqual([]);
  const otherOwnerUnit = { ...unit, landlord_id: "owner-b" };
  await expect(
    loadLeaseStatements(
      fixture({ units: [otherOwnerUnit] }).supabase,
      "tenant-a",
      "owner-a",
      today,
    ),
  ).rejects.toThrow("Could not read all statement units.");
});

test("prefers the current lease and uses the Nairobi end date for early termination", async () => {
  const ended = {
    ...lease,
    id: "lease-terminated",
    status: "terminated",
    start_date: "2026-08-15",
    end_date: "2027-08-01",
    terminated_at: "2026-10-31T21:30:00Z",
  };
  const oldNoEnd = {
    ...lease,
    id: "lease-no-end",
    status: "expired",
    start_date: "2026-07-08",
  };
  const { supabase } = fixture({ leases: [ended, oldNoEnd, lease] });
  const entries = await loadLeaseStatements(
    supabase,
    "tenant-a",
    "owner-a",
    today,
  );
  expect(entries.map(({ lease }) => lease.id)).toEqual([
    lease.id,
    ended.id,
    oldNoEnd.id,
  ]);
  expect(entries[1]).toMatchObject({
    lease: { end_date: "2026-11-01" },
    agreedEndDate: "2027-08-01",
  });
  expect(entries[2].lease).toMatchObject({
    end_date: null,
    billingEndUnknown: true,
  });
});
