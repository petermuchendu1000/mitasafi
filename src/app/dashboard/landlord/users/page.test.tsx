import { fireEvent, render, screen } from "@testing-library/react";
import { getCachedRoles, getCachedUser } from "@/lib/cache/queries";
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
});
