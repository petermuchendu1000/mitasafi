import { render, screen, within } from "@testing-library/react";
import { listAdminPayouts } from "@/lib/services/admin-payouts";
import AdminPayoutsPage from "./page";

jest.mock("server-only", () => ({}), { virtual: true });
jest.mock("@/lib/identity/require-admin", () => ({ requireAdmin: jest.fn() }));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));
jest.mock("@/lib/services/admin-payouts", () => ({
  ...jest.requireActual("@/lib/services/admin-payouts"),
  listAdminPayouts: jest.fn(),
}));

const listPayouts = jest.mocked(listAdminPayouts);

it.each([
  { state: "empty", error: null, status: "No open payouts" },
  {
    state: "unavailable",
    error: "Payout data unavailable",
    status: "Couldn’t load payouts.",
  },
])(
  "keeps refund operations reachable when payout results are $state",
  async ({ error, status }) => {
    listPayouts.mockReset().mockResolvedValue({ data: [], total: 0, error });
    render(await AdminPayoutsPage({ searchParams: Promise.resolve({}) }));

    expect(
      screen.getByRole("heading", { name: "Provider payouts" }),
    ).toBeVisible();
    expect(screen.getByText(status)).toBeVisible();
    expect(listPayouts).toHaveBeenCalledTimes(1);
    expect(listPayouts).toHaveBeenCalledWith({
      status: "open",
      reference: undefined,
      page: 1,
      pageSize: 20,
    });

    const operations = within(
      screen.getByRole("navigation", { name: "Refund operations" }),
    );
    expect(
      operations.getByRole("link", { name: /Deposit refund review/ }),
    ).toHaveAttribute("href", "/admin/deposit-refund-evidence");
    expect(
      operations.getByRole("link", { name: "Deposit refund funding" }),
    ).toHaveAttribute("href", "/admin/deposit-refund-sources");
  },
);
