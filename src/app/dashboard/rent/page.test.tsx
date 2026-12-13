import { render, screen } from "@testing-library/react";
import { getMyHomeContact } from "@/lib/tenant/resident-contact";
import { getLeaseAgreementHref } from "@/lib/landlord/lease-agreements";
import RentPage from "./page";
import { RentClient } from "./RentClient";

const tenantId = "ac076264-e0d8-4cd1-9ebf-a7ef62d2e382";
const primaryId = "dd87b0d8-0169-4feb-a443-2a9e72d40d2e";
const selectedId = "4d823250-8fd2-4ed5-b8e7-708f868a6ac6";
const draftId = "a38cbeb3-bfe9-4a92-b5c1-4090f655fe79";
const unitId = "27961eb3-f00d-4869-93db-5266cb3912eb";
const selectedUnitId = "71a3f032-50ed-4ee4-a573-e6ed8b4aa91e";
const primaryBuildingId = "2ad7f27e-b5d8-4f11-af8d-3964ecd78a42";
const selectedBuildingId = "7c072b4f-1307-494b-94af-7e4979f492f1";
const landlordId = "0a835771-34d4-447c-acd8-70146539e79e";
const reportId = "cdbfa777-6b91-4b59-bd5f-44d29588fb67";
const oldReportId = "d6dd5afe-d14a-4994-b780-ee5f001dc60b";
const visitVersion = "6ef82864-b6f0-4ce8-82fc-afcf8a941bef";
const completionVersion = "41ecbc56-531d-4bf1-9bad-c53e2191a519";
const readBilling = jest.fn();
const readConversation = jest.fn();
const getUser = jest.fn();
const scopes: string[] = [];
const buildingScopes: unknown[][] = [];

jest.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      getUser: () => getUser(),
    },
    from: (table: string) => query(table),
  }),
}));
jest.mock("@/lib/payments/palpluss-rent", () => ({
  readTenantRentBilling: (...args: unknown[]) => readBilling(...args),
}));
jest.mock("@/lib/services/dashboard", () => ({
  getCustomerUnreadMessageCount: async () => 0,
}));
jest.mock("@/lib/tenant/resident-contact", () => ({
  getMyHomeContact: jest.fn(),
}));
jest.mock("@/lib/tenant/lease-messages", () => ({
  readLeaseConversation: (...args: unknown[]) => readConversation(...args),
}));
jest.mock("@/lib/landlord/lease-agreements", () => ({
  getLeaseAgreementHref: jest.fn(),
}));
jest.mock("next/navigation", () => ({
  redirect: (destination: string) => { throw new Error(destination); },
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
  unit_id: selectedUnitId,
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
    { ...lease, id: selectedId, unit_id: selectedUnitId },
    {
      ...lease,
      id: draftId,
      start_date: "2099-01-01",
      status: "pending_signature",
    },
  ],
  units: [
    { id: unitId, building_id: primaryBuildingId, unit_number: "A12", currency: "KES" },
    { id: selectedUnitId, building_id: selectedBuildingId, unit_number: "A12", currency: "KES" },
  ],
  buildings: [
    { id: primaryBuildingId, name: "Main Court", area: "Kilimani" },
    { id: selectedBuildingId, name: "North Court", area: "Kileleshwa", access_instructions: "North gate" },
    { id: "unrelated-building", name: "Never shown", access_instructions: "Unrelated" },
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
      if (table === "buildings") buildingScopes.push(values);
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
    is: (name: string, value: null) => {
      filters.push((row) => (row[name] ?? null) === value);
      return chain;
    },
    not: (name: string, operator: string, value: null) => {
      if (operator !== "is") throw new Error("Unknown negated predicate");
      filters.push((row) => (row[name] ?? null) !== value);
      return chain;
    },
    gte: (name: string, value: string) => {
      filters.push((row) => typeof row[name] === "string" && row[name] >= value);
      return chain;
    },
    lte: (name: string, value: string) => {
      filters.push((row) => typeof row[name] === "string" && row[name] <= value);
      return chain;
    },
    lt: (name: string, value: string) => {
      filters.push((row) => typeof row[name] === "string" && row[name] < value);
      return chain;
    },
    or: (value: string) => {
      if (value.startsWith("lease_id.eq.")) {
        scopes.push(value);
        const leaseId = value.split(",")[0].replace("lease_id.eq.", "");
        filters.push((row) => row.lease_id === leaseId || row.lease_id === null);
        return chain;
      }
      const statuses = /^status\.in\.\(([^)]+)\),status\.is\.null$/.exec(value)?.[1].split(",");
      if (!statuses) throw new Error("Unknown repair predicate");
      filters.push((row) => row.status === null || statuses.includes(String(row.status)));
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
  buildingScopes.length = 0;
  getUser.mockResolvedValue({ data: { user: { id: "verified-actor" } } });
  readBilling.mockResolvedValue({ billing: null });
  readConversation.mockResolvedValue({ outcome: "not_available" });
  jest.mocked(getMyHomeContact).mockResolvedValue(null);
  jest.mocked(getLeaseAgreementHref).mockResolvedValue(null);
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
    residentContact: null,
  });
  expect(getMyHomeContact).not.toHaveBeenCalled();
  expect(readConversation).not.toHaveBeenCalled();
});

it.each(["", "1b4f441e-796a-4efb-afd2-ee5c9b7ff7df"])(
  "keeps an unavailable repair destination from submitting against a fallback lease",
  async (requestedLease) => {
    render(
      await RentPage({
        searchParams: Promise.resolve({
          lease: requestedLease,
          tab: "repairs",
          repair: reportId,
        }),
      }),
    );
    expect(props()).toMatchObject({
      leaseId: primaryId,
      repairReportingAllowed: false,
      requestedRepairUnavailable: true,
      awaitingRepairResponse: [],
    });
    expect(props().maintenance.some(({ id }) => id === reportId)).toBe(false);
    expect(readConversation).not.toHaveBeenCalled();
  },
);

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

it("preserves a verified-format lease across sign-in without requiring a billing period", async () => {
  getUser.mockResolvedValueOnce({ data: { user: null } });

  await expect(RentPage({
    searchParams: Promise.resolve({ lease: selectedId.toUpperCase() }),
  })).rejects.toThrow("/login?redirectTo=" + encodeURIComponent("/dashboard/rent?lease=" + selectedId));
});

it("keeps a malformed lease request unavailable across sign-in", async () => {
  getUser.mockResolvedValueOnce({ data: { user: null } });

  await expect(RentPage({
    searchParams: Promise.resolve({ lease: "unsafe/value", period: "2026-12" }),
  })).rejects.toThrow("/login?redirectTo=" + encodeURIComponent("/dashboard/rent?lease="));
});

it.each(["", "1b4f441e-796a-4efb-afd2-ee5c9b7ff7df", [selectedId, primaryId]])(
  "provides the unavailable state and skips billing for an explicit unavailable home",
  async (requestedLease) => {
    render(await RentPage({
      searchParams: Promise.resolve({ lease: requestedLease, period: "2026-12" }),
    }));

    expect(jest.mocked(RentClient).mock.calls.at(-1)?.[0]).toEqual({
      state: "lease-unavailable",
    });
    expect(readBilling).not.toHaveBeenCalled();
    expect(getMyHomeContact).not.toHaveBeenCalled();
    expect(getLeaseAgreementHref).not.toHaveBeenCalled();
  },
);

it("scopes the contact, agreement, billing, and building labels to selected and owned homes", async () => {
  const contact = { name: "North Court Office", phone: "+254712345678" };
  const documentHref = "/api/leases/" + selectedId + "/agreement";
  jest.mocked(getMyHomeContact).mockResolvedValueOnce(contact);
  jest.mocked(getLeaseAgreementHref).mockResolvedValueOnce(documentHref);

  render(await RentPage({
    searchParams: Promise.resolve({ lease: selectedId }),
  }));

  expect(readBilling).toHaveBeenCalledWith("verified-actor", selectedId);
  expect(getMyHomeContact).toHaveBeenCalledWith("verified-actor", selectedId);
  expect(getLeaseAgreementHref).toHaveBeenCalledWith("verified-actor", selectedId, null);
  expect(props()).toMatchObject({
    buildingName: "North Court",
    area: "Kileleshwa",
    accessInstructions: "North gate",
    residentContact: contact,
    leaseDocumentUrl: documentHref,
  });
  expect(buildingScopes).toEqual([
    [primaryBuildingId, selectedBuildingId],
    [primaryBuildingId, selectedBuildingId],
  ]);
  expect(props().leaseOptions).toEqual(expect.arrayContaining([
    expect.objectContaining({
      id: primaryId,
      unitNumber: "A12",
      buildingLabel: "Main Court, Kilimani",
    }),
    expect.objectContaining({
      id: selectedId,
      unitNumber: "A12",
      buildingLabel: "North Court, Kileleshwa",
    }),
  ]));
});

it.each([
  { canSend: true, hasMessages: false },
  { canSend: false, hasMessages: true },
])("reads only a conversation summary for the selected, active lease", async (access) => {
  readConversation.mockResolvedValueOnce({
    outcome: "ok",
    participant: "resident",
    ...access,
    messages: [{ body: "Private message body" }],
  });

  render(await RentPage({
    searchParams: Promise.resolve({ lease: selectedId }),
  }));

  expect(readConversation).toHaveBeenCalledTimes(1);
  expect(readConversation).toHaveBeenCalledWith("verified-actor", selectedId, {
    summaryOnly: true,
  });
  expect(props()).toMatchObject({ leaseMessagesAvailable: true });
  expect(JSON.stringify(props())).not.toContain("Private message body");
});

it.each([
  { outcome: "ok", participant: "owner", canSend: true, hasMessages: true },
  { outcome: "ok", participant: "resident", canSend: false, hasMessages: false },
  { outcome: "error" },
])("keeps the conversation entry hidden without resident access", async (access) => {
  readConversation.mockResolvedValueOnce(access);
  render(await RentPage({
    searchParams: Promise.resolve({ lease: selectedId }),
  }));
  expect(props()).toMatchObject({ leaseMessagesAvailable: false });
});
