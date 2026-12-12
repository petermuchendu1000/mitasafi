import { fireEvent, render, screen } from "@testing-library/react";
import { getCachedRoles, getCachedUser } from "@/lib/cache/queries";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import UsersPage from "./page";

const mockRefresh = jest.fn();
jest.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: mockRefresh }),
  redirect: (href: string) => {
    throw new Error(href);
  },
}));
jest.mock("@/lib/cache/queries", () => ({
  getCachedRoles: jest.fn(),
  getCachedUser: jest.fn(),
}));
jest.mock("@/lib/supabase/server", () => ({ createClient: jest.fn() }));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));
jest.mock("../settings/actions", () => ({
  removeStaffMember: jest.fn(),
  saveStaffMember: jest.fn(),
  setStaffStatus: jest.fn(),
}));

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(getCachedUser).mockResolvedValue({
    user: {
      id: "landlord",
      app_metadata: {},
      user_metadata: {},
      aud: "authenticated",
      created_at: "2026-12-01",
    },
    error: null,
  });
  jest.mocked(getCachedRoles).mockResolvedValue({
    roles: [{ role: "landlord", isVerified: false }],
    error: null,
  });
});

it("shows a retry when team settings cannot be read", async () => {
  function reader(table: string) {
    return {
      select: jest.fn().mockReturnThis(),
      eq: jest.fn().mockReturnThis(),
      order: jest.fn().mockResolvedValue({ data: [], error: null }),
      maybeSingle: jest.fn().mockResolvedValue({
        data: null,
        error: table === "landlord_settings" ? { code: "error" } : null,
      }),
    };
  }
  jest.mocked(createClient).mockResolvedValue({
    from: jest.fn(reader),
  } as unknown as Awaited<ReturnType<typeof createClient>>);

  render(await UsersPage());
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Couldn’t load your team details.",
  );
  expect(screen.queryByText("Team setup is off.")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(mockRefresh).toHaveBeenCalledTimes(1);
});

it("keeps non-landlords away from the team queries", async () => {
  jest.mocked(getCachedRoles).mockResolvedValue({
    roles: [{ role: "admin", isVerified: true }],
    error: null,
  });
  await expect(UsersPage()).rejects.toThrow("/dashboard");
  expect(createClient).not.toHaveBeenCalled();
  expect(createAdminClient).not.toHaveBeenCalled();
});

const staffId = "00000000-0000-4000-8000-000000000002";

function teamPageDatabase(enableStaffAccess: boolean) {
  jest.mocked(createClient).mockResolvedValue({
    from: jest.fn((table: string) => ({
      select: jest.fn().mockReturnThis(),
      eq: jest.fn().mockReturnThis(),
      order: jest.fn().mockResolvedValue({ data: table === "property_staff" ? [{
        id: staffId,
        first_name: "Jane",
        last_name: "Achieng",
        full_name: "Jane Achieng",
        phone: "+254700000001",
        staff_role: "caretaker",
        status: "invited",
        user_id: null,
      }] : [], error: null }),
      maybeSingle: jest.fn().mockResolvedValue({
        data: { enable_staff_access: enableStaffAccess }, error: null,
      }),
    })),
  } as unknown as Awaited<ReturnType<typeof createClient>>);
}

it("renders only the expiration of a current invite for an owner’s pending user", async () => {
  const expiresAt = new Date(Date.now() + 3_600_000).toISOString();
  teamPageDatabase(true);
  const rpc = jest.fn().mockResolvedValue({
    data: [{ staff_id: staffId, expires_at: expiresAt, code: "hidden-code" }],
    error: null,
  });
  jest.mocked(createAdminClient).mockReturnValue({ rpc } as unknown as ReturnType<typeof createAdminClient>);
  render(await UsersPage());
  expect(rpc).toHaveBeenCalledWith("list_property_staff_invites", { p_actor_id: "landlord" });
  expect(screen.getByText("Invite ready")).toBeVisible();
  expect(screen.getByText(/EAT$/)).toHaveAttribute("datetime", expiresAt);
  expect(screen.queryByText("hidden-code")).not.toBeInTheDocument();
  expect(screen.queryByRole("textbox", { name: "Invite code" })).not.toBeInTheDocument();
});

it("keeps roster management available when the invite lookup fails", async () => {
  teamPageDatabase(true);
  const rpc = jest.fn().mockResolvedValue({ data: null, error: { message: "private" } });
  jest.mocked(createAdminClient).mockReturnValue({ rpc } as unknown as ReturnType<typeof createAdminClient>);
  render(await UsersPage());
  expect(screen.getByRole("alert")).toHaveTextContent("Invite status is temporarily unavailable.");
  expect(screen.getByRole("button", { name: "Edit Jane Achieng" })).toBeEnabled();
  expect(screen.queryByRole("button", { name: "Create invite for Jane Achieng" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(mockRefresh).toHaveBeenCalledTimes(1);
});

it("skips the invite lookup while team setup is off", async () => {
  teamPageDatabase(false);
  render(await UsersPage());
  expect(screen.getByText("Team setup is off.")).toBeVisible();
  expect(screen.getByRole("button", { name: "Pause Jane Achieng" })).toBeEnabled();
  expect(createAdminClient).not.toHaveBeenCalled();
});
