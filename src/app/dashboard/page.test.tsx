import { getCachedRoles } from "@/lib/cache/queries";
import type { RoleName } from "@/lib/identity/roles";
import { propertyTeamPath } from "@/lib/security/route-access";
import { createClient } from "@/lib/supabase/server";
import { getCustomerDashboardData } from "@/lib/services/dashboard";
import DashboardPage from "./page";

jest.mock("@/lib/cache/queries", () => ({ getCachedRoles: jest.fn() }));
jest.mock("@/lib/supabase/server", () => ({ createClient: jest.fn() }));
jest.mock("@/lib/services/dashboard", () => ({ getCustomerDashboardData: jest.fn() }));
jest.mock("@/components/dashboard/services", () => ({
  CustomerDashboardShell: () => null,
  ActiveBookingsWidget: () => null,
  QuickActions: () => null,
  UpcomingSchedule: () => null,
  SpendSummary: () => null,
  ActivityFeed: () => null,
}));
jest.mock("next/navigation", () => ({
  redirect: (destination: string) => { throw new Error(destination); },
}));

const userId = "bb3038b8-c44c-4544-8e4a-f7f68fc5bfdc";
const serviceOverview = {
  activeBookings: [],
  upcomingBookings: [],
  recentActivity: [],
  spendSummary: {
    spent_this_month: 0,
    payments_this_month: 0,
    pending_payments: 0,
    total_spent: 0,
  },
  savedProvidersCount: 0,
  unreadMessageCount: 0,
  activeBookingsCount: 0,
};

function configure({
  home = false,
  application = false,
  assignment = false,
  role,
  extraRoles = [],
  lease,
}: {
  home?: boolean;
  application?: boolean;
  assignment?: boolean;
  role?: RoleName;
  extraRoles?: RoleName[];
  lease?: { status: string; start: string; end: string | null };
}) {
  const homes = home ? [{ id: "home" }] : [];
  const homePage = { data: homes, error: null };
  const homeRead = {
    order: jest.fn().mockReturnThis(),
    limit: jest.fn().mockReturnThis(),
    gt: jest.fn().mockResolvedValue({ data: [], error: null }),
    then: (resolve: (page: typeof homePage) => void) => Promise.resolve(homePage).then(resolve),
  };
  let leaseMatches = Boolean(lease);
  const leaseRead = {
    in: jest.fn().mockReturnThis(),
    eq: jest.fn(),
    lte: jest.fn(),
    or: jest.fn(),
    limit: jest.fn(async () => ({ data: leaseMatches ? [{ id: "lease" }] : [] })),
  };
  leaseRead.eq.mockImplementation((field: string, value: string) => {
    if (field === "status" && lease?.status !== value) leaseMatches = false;
    return leaseRead;
  });
  leaseRead.lte.mockImplementation((field: string, value: string) => {
    if (field === "start_date" && lease && lease.start > value) leaseMatches = false;
    return leaseRead;
  });
  leaseRead.or.mockImplementation((predicate: string) => {
    const day = predicate.split(".").at(-1) ?? "";
    if (lease?.end && lease.end < day) leaseMatches = false;
    return leaseRead;
  });
  const applicationsRead = {
    eq: jest.fn().mockReturnThis(),
    limit: jest.fn().mockResolvedValue({ data: application ? [{ id: "application" }] : [] }),
  };
  const teamRead = {
    eq: jest.fn().mockReturnThis(),
    limit: jest.fn().mockResolvedValue({ data: assignment ? [{ id: "assignment" }] : [] }),
  };
  const from = jest.fn().mockImplementation((table: string) => {
    switch (table) {
      case "profiles": return { select: () => ({ eq: () => ({ single: async () => ({ data: null }) }) }) };
      case "tenant_self": return { select: () => homeRead };
      case "leases": return { select: () => leaseRead };
      case "rental_applications": return { select: () => applicationsRead };
      case "property_staff": return { select: () => teamRead };
      default: throw new Error(`Unexpected table ${table}`);
    }
  });
  jest.mocked(createClient).mockResolvedValue({
    auth: { getUser: jest.fn().mockResolvedValue({ data: { user: { id: userId } } }) },
    from,
  } as unknown as Awaited<ReturnType<typeof createClient>>);
  jest.mocked(getCachedRoles).mockResolvedValue({
    roles: [...(role ? [role] : []), ...extraRoles].map((item) => ({
      role: item,
      isVerified: false,
    })),
    error: null,
  });
  return { from, teamRead, leaseRead };
}

function openDashboard(params: Record<string, string> = {}) {
  return DashboardPage({ searchParams: Promise.resolve(params) });
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers().setSystemTime(new Date("2026-12-12T21:30:00Z"));
  jest.mocked(getCustomerDashboardData).mockResolvedValue(serviceOverview);
});

afterEach(() => jest.useRealTimers());

it("gives linked My Home precedence over applications and the team workspace", async () => {
  const { from } = configure({ home: true, application: true, assignment: true });
  await expect(openDashboard()).rejects.toThrow("/dashboard/rent");
  expect(from).not.toHaveBeenCalledWith("rental_applications");
  expect(from).not.toHaveBeenCalledWith("property_staff");
});

it("preserves application history as the next existing roleless destination", async () => {
  const { from } = configure({ application: true, assignment: true });
  await expect(openDashboard()).rejects.toThrow("/dashboard/applications");
  expect(from).not.toHaveBeenCalledWith("property_staff");
});

it("opens the workspace for an active assignment visible to its signed-in member", async () => {
  const { teamRead } = configure({ assignment: true });
  await expect(openDashboard()).rejects.toThrow(propertyTeamPath);
  expect(teamRead.eq.mock.calls).toEqual([
    ["user_id", userId],
    ["status", "active"],
  ]);
  expect(teamRead.limit).toHaveBeenCalledWith(1);
});

it("keeps ordinary role setup for accounts without a visible active assignment", async () => {
  configure({});
  await expect(openDashboard()).rejects.toThrow("/signup");
});

it.each([
  ["landlord", "/dashboard/landlord"],
  ["service_provider", "/dashboard/provider"],
] as const)("keeps the existing %s dashboard as the default", async (role, destination) => {
  const { from } = configure({ role, assignment: true });
  await expect(openDashboard()).rejects.toThrow(destination);
  expect(from).not.toHaveBeenCalledWith("property_staff");
});

it("opens My Home when a customer has a linked lease starting on the current Nairobi day", async () => {
  const { leaseRead } = configure({
    home: true,
    role: "tenant",
    lease: { status: "active", start: "2026-12-13", end: null },
  });

  await expect(openDashboard()).rejects.toThrow("/dashboard/rent");
  expect(leaseRead.in).toHaveBeenCalledWith("tenant_id", ["home"]);
  expect(leaseRead.eq).toHaveBeenCalledWith("status", "active");
  expect(leaseRead.lte).toHaveBeenCalledWith("start_date", "2026-12-13");
  expect(leaseRead.or).toHaveBeenCalledWith("end_date.is.null,end_date.gte.2026-12-13");
  expect(getCustomerDashboardData).not.toHaveBeenCalled();
});

it.each([
  { status: "active", start: "2025-01-01", end: "2026-12-12" },
  { status: "active", start: "2026-12-14", end: null },
  { status: "expired", start: "2025-01-01", end: null },
])("opens Services by default for a customer without a current lease", async (lease) => {
  configure({ role: "tenant", home: true, lease });

  await openDashboard();
  expect(getCustomerDashboardData).toHaveBeenCalledWith(userId);
});

it("keeps the explicit Services view reachable from My Home for a linked roleless resident", async () => {
  const { from } = configure({ home: true });

  await openDashboard({ activeRole: "tenant", view: "services" });
  expect(getCustomerDashboardData).toHaveBeenCalledWith(userId);
  expect(from).not.toHaveBeenCalledWith("rental_applications");
});

it("keeps the explicit Services view reachable with a second landlord role", async () => {
  const { from } = configure({ home: true, role: "tenant", extraRoles: ["landlord"] });

  await expect(openDashboard()).rejects.toThrow("/dashboard/landlord");
  await openDashboard({ activeRole: "tenant", view: "services" });
  expect(getCustomerDashboardData).toHaveBeenCalledWith(userId);
  expect(from).not.toHaveBeenCalledWith("tenant_self");
});
