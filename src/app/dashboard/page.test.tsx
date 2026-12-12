import { getCachedRoles } from "@/lib/cache/queries";
import type { RoleName } from "@/lib/identity/roles";
import { propertyTeamPath } from "@/lib/security/route-access";
import { createClient } from "@/lib/supabase/server";
import DashboardPage from "./page";

jest.mock("@/lib/cache/queries", () => ({ getCachedRoles: jest.fn() }));
jest.mock("@/lib/supabase/server", () => ({ createClient: jest.fn() }));
jest.mock("@/lib/services/dashboard", () => ({ getCustomerDashboardData: jest.fn() }));
jest.mock("@/components/dashboard/services", () => ({}));
jest.mock("next/navigation", () => ({
  redirect: (destination: string) => { throw new Error(destination); },
}));

const userId = "bb3038b8-c44c-4544-8e4a-f7f68fc5bfdc";

function configure({
  home = false,
  application = false,
  assignment = false,
  role,
}: {
  home?: boolean;
  application?: boolean;
  assignment?: boolean;
  role?: RoleName;
}) {
  const homeRead = { limit: jest.fn().mockResolvedValue({ data: home ? [{ id: "home" }] : [] }) };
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
    roles: role ? [{ role, isVerified: false }] : [],
    error: null,
  });
  return { from, teamRead };
}

function openDashboard() {
  return DashboardPage({ searchParams: Promise.resolve({}) });
}

beforeEach(() => jest.clearAllMocks());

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
