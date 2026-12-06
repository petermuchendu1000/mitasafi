import { render, screen } from "@testing-library/react";
import AdminDashboardPage from "@/app/admin/page";
import { requireAdmin } from "@/lib/identity/require-admin";
import { createAdminClient } from "@/lib/supabase/admin";

jest.mock("@/lib/identity/require-admin");
jest.mock("@/lib/supabase/admin");

const mockedAdminGate = jest.mocked(requireAdmin);
const mockedClient = jest.mocked(createAdminClient);

beforeEach(() => {
  jest.resetAllMocks();
});

it("authorizes the dashboard before reading an admin-only queue count", async () => {
  mockedAdminGate.mockResolvedValue({
    userId: null,
    error: "Admin access required.",
  });

  expect(await AdminDashboardPage()).toBeNull();
  expect(mockedClient).not.toHaveBeenCalled();
});

it("shows the authorized admin a live pending count and a link to its queue", async () => {
  mockedAdminGate.mockResolvedValue({ userId: "admin-id", error: null });
  const eq = jest.fn().mockResolvedValue({ count: 2, error: null });
  const from = jest.fn().mockReturnValue({ select: () => ({ eq }) });
  mockedClient.mockReturnValue({ from } as unknown as ReturnType<
    typeof createAdminClient
  >);

  render(await AdminDashboardPage());

  expect(from).toHaveBeenCalledWith("provider_verification_reviews");
  expect(eq).toHaveBeenCalledWith("status", "pending");
  expect(
    screen.getByRole("link", {
      name: "Provider verification 2 awaiting review",
    }),
  ).toHaveAttribute("href", "/admin/verifications");
});
