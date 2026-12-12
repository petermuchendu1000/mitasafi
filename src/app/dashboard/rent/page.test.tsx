import { render, screen } from "@testing-library/react";
import RentPage from "./page";
import { RentClient } from "./RentClient";

const tenantId = "ac076264-e0d8-4cd1-9ebf-a7ef62d2e382";
const primaryId = "dd87b0d8-0169-4feb-a443-2a9e72d40d2e";
const selectedId = "4d823250-8fd2-4ed5-b8e7-708f868a6ac6";
const draftId = "a38cbeb3-bfe9-4a92-b5c1-4090f655fe79";
const unitId = "27961eb3-f00d-4869-93db-5266cb3912eb";
const landlordId = "0a835771-34d4-447c-acd8-70146539e79e";
const reportId = "cdbfa777-6b91-4b59-bd5f-44d29588fb67";
const oldReportId = "d6dd5afe-d14a-4994-b780-ee5f001dc60b";
const visitVersion = "6ef82864-b6f0-4ce8-82fc-afcf8a941bef";
const completionVersion = "41ecbc56-531d-4bf1-9bad-c53e2191a519";
const readBilling = jest.fn();
const scopes: string[] = [];

jest.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({ data: { user: { id: "verified-actor" } } }),
    },
    from: (table: string) => query(table),
  }),
}));
jest.mock("@/lib/payments/palpluss-rent", () => ({
  readTenantRentBilling: () => readBilling(),
}));
jest.mock("@/lib/services/dashboard", () => ({
  getCustomerUnreadMessageCount: async () => 0,
}));
jest.mock("./payment-plans/read", () => ({
  readTenantPaymentPlans: async () => null,
}));
jest.mock("./tax-invoices/read", () => ({
  readTenantTaxInvoices: async () => null,
}));
jest.mock("@/components/dashboard/services", () => ({
  CustomerDashboardShell: ({ children }: { children: React.ReactNode }) =>
    children,
}));
jest.mock("./RentClient", () => ({
  RentClient: jest.fn(() => <div>My Home fixture</div>),
}));

const lease = {
  unit_id: unitId,
  tenant_id: tenantId,
  landlord_id: landlordId,
  start_date: "2025-01-01",
  end_date: "2099-12-31",
  monthly_rent: 21000,
  rent_due_day: 5,
  status: "active",
};
const repair = {
  id: reportId,
  tenant_id: tenantId,
  landlord_id: landlordId,
  unit_id: unitId,
  title: "Shower repair",
  category: "plumbing",
  status: "open",
  urgency: "normal",
  reported_at: "2026-12-01T10:00:00Z",
  completed_at: null,
  scheduled_date: null,
  scheduled_time_slot: null,
};
type Row = Record<string, string | number | null>;
const records: Record<string, Row[]> = {
  profiles: [],
  tenant_self: [{ id: tenantId, phone: null }],
  leases: [
    { ...lease, id: primaryId, start_date: "2025-08-01" },
    { ...lease, id: selectedId },
    {
      ...lease,
      id: draftId,
      start_date: "2099-01-01",
      status: "pending_signature",
    },
  ],
  units: [
    { id: unitId, building_id: null, unit_number: "A12", currency: "KES" },
  ],
  payments: [],
  maintenance_requests: [
    {
      ...repair,
      lease_id: selectedId,
      scheduled_date: "2098-12-18",
      scheduled_time_slot: "morning",
      visit_version: visitVersion,
      visit_response: "confirmed",
      completion_version: completionVersion,
      completion_response: "needs_attention",
    },
    {
      ...repair,
      id: oldReportId,
      lease_id: null,
      title: "Old request",
      visit_version: "05b801bc-5057-4561-98fb-4945da1c0e0e",
      completion_version: "9ef4f82a-570d-4e48-a37d-0e2d0aec3cf1",
    },
    {
      ...repair,
      id: "other-lease-request",
      lease_id: primaryId,
      title: "Different lease repair",
    },
  ],
};

function query(table: string) {
  const filters: Array<(row: Row) => boolean> = [];
  let orderedId = false;
  function data() {
    const rows = (records[table] ?? []).filter((row) =>
      filters.every((filter) => filter(row)),
    );
    return orderedId
      ? rows.sort((a, b) => String(a.id).localeCompare(String(b.id)))
      : rows;
  }
  const chain = {
    select: () => chain,
    order: (key: string) => {
      if (key === "id") orderedId = true;
      return chain;
    },
    limit: () => chain,
    in: (name: string, values: unknown[]) => {
      filters.push((row) => values.includes(row[name]));
      return chain;
    },
    gt: (name: string, value: string) => {
      filters.push((row) => String(row[name]) > value);
      return chain;
    },
    eq: (name: string, value: unknown) => {
      filters.push((row) => row[name] === value);
      return chain;
    },
    or: (last: string) => {
      scopes.push(last);
      const leaseId = last.split(",")[0].replace("lease_id.eq.", "");
      filters.push((row) => row.lease_id === leaseId || row.lease_id === null);
      return chain;
    },
    maybeSingle: async () => ({ data: data()[0] ?? null, error: null }),
    then: (resolve: (value: { data: Row[]; error: null }) => void) => {
      return Promise.resolve({ data: data(), error: null }).then(resolve);
    },
  };
  return chain;
}

beforeEach(() => {
  jest.clearAllMocks();
  scopes.length = 0;
  readBilling.mockResolvedValue({ billing: null });
});

function props() {
  const last = jest.mocked(RentClient).mock.calls.at(-1)?.[0];
  expect(last?.state).toBe("ok");
  if (last?.state !== "ok") throw new Error("Expected active home");
  return last;
}

it("reads the exact secondary lease plus legacy repairs for its verified home", async () => {
  render(
    await RentPage({
      searchParams: Promise.resolve({
        lease: selectedId,
        tab: "repairs",
        repair: reportId,
      }),
    }),
  );
  expect(screen.getByText("My Home fixture")).toBeInTheDocument();
  expect(props()).toMatchObject({
    leaseId: selectedId,
    primaryLease: false,
    repairReportingAllowed: true,
    highlightedRepairId: reportId,
  });
  expect(props().maintenance.map(({ id }) => id)).toEqual([
    reportId,
    oldReportId,
  ]);
  expect(
    props().maintenance.map(({ supportsPhotos }) => supportsPhotos),
  ).toEqual([true, false]);
  expect(props().maintenance.map(({ visit }) => visit)).toEqual([
    { version: visitVersion, response: "confirmed" },
    undefined,
  ]);
  expect(props().maintenance.map(({ completion }) => completion)).toEqual([
    { version: completionVersion, response: "needs_attention" },
    undefined,
  ]);
  expect(scopes).toEqual([
    `lease_id.eq.${selectedId},lease_id.is.null`,
    `lease_id.eq.${selectedId},lease_id.is.null`,
  ]);
});

it("keeps a visible future lease read-only", async () => {
  render(
    await RentPage({
      searchParams: Promise.resolve({ lease: draftId, tab: "repairs" }),
    }),
  );
  expect(props()).toMatchObject({
    leaseId: draftId,
    repairReportingAllowed: false,
  });
});

it("keeps an unavailable repair destination from submitting against a fallback lease", async () => {
  render(
    await RentPage({
      searchParams: Promise.resolve({
        lease: "1b4f441e-796a-4efb-afd2-ee5c9b7ff7df",
        tab: "repairs",
        repair: reportId,
      }),
    }),
  );
  expect(props()).toMatchObject({
    leaseId: primaryId,
    repairReportingAllowed: false,
    requestedRepairUnavailable: true,
  });
  expect(props().maintenance.some(({ id }) => id === reportId)).toBe(false);
});

it("preserves the repair workflow when the rent checkout read is unavailable", async () => {
  readBilling.mockResolvedValueOnce(null);
  render(
    await RentPage({
      searchParams: Promise.resolve({ lease: selectedId, tab: "repairs" }),
    }),
  );
  expect(props()).toMatchObject({
    leaseId: selectedId,
    initialRepairs: true,
    repairReportingAllowed: true,
    repairOnly: true,
  });
});
