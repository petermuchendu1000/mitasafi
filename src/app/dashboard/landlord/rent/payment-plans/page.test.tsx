import { fireEvent, render, screen, within } from "@testing-library/react";
import { getCachedRoles, getCachedUser } from "@/lib/cache/queries";
import { createAdminClient } from "@/lib/supabase/admin";
import LandlordPaymentPlans from "./page";

jest.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(path);
  },
}));
jest.mock("@/components/landing/home-font", () => ({
  homeFont: { variable: "font" },
}));
jest.mock("@/lib/cache/queries", () => ({
  getCachedUser: jest.fn(),
  getCachedRoles: jest.fn(),
}));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));
jest.mock("./actions", () => ({
  proposePlan: jest.fn(),
  withdrawPlan: jest.fn(),
}));

const actor = "30000000-0000-4000-8000-000000000001";
const billId = "30000000-0000-4000-8000-000000000002";
const planId = "30000000-0000-4000-8000-000000000003";
const rpc = jest.fn();
const bill = {
  id: billId,
  period: "2026-12",
  unit_label: "B2",
  balance: 900.25,
};
const accepted = {
  id: planId,
  bill_id: billId,
  lease_id: actor,
  period: "2026-11",
  unit_label: "B3",
  status: "accepted",
  created_at: "2026-12-04T18:00:00Z",
  balance: 100,
  installments: [
    { due_on: "2026-12-05", amount: 100, remaining: 0 },
    { due_on: "2026-12-08", amount: 150, remaining: 100 },
  ],
};
const fixture = { today: "2026-12-09", eligible_bills: [bill], plans: [] };

beforeEach(() => {
  jest.resetAllMocks();
  Object.defineProperty(window.AbortSignal, "timeout", {
    configurable: true,
    value: () => new AbortController().signal,
  });
  jest
    .mocked(getCachedUser)
    .mockResolvedValue({ user: { id: actor }, error: null } as Awaited<
      ReturnType<typeof getCachedUser>
    >);
  jest.mocked(getCachedRoles).mockResolvedValue({
    roles: [{ role: "landlord", isVerified: true }],
    error: null,
  });
  jest
    .mocked(createAdminClient)
    .mockReturnValue({ rpc } as unknown as ReturnType<
      typeof createAdminClient
    >);
  rpc.mockImplementation(() => ({
    abortSignal: async () => ({ data: fixture, error: null }),
  }));
});

test("shows the exact bill remainder and enables a proposal only after its amounts and dates match", async () => {
  render(await LandlordPaymentPlans());
  expect(rpc).toHaveBeenCalledWith("get_rent_payment_plans", {
    p_actor_id: actor,
    p_side: "landlord",
  });
  fireEvent.change(screen.getByLabelText("Rent bill"), {
    target: { value: billId },
  });
  const submit = screen.getByRole("button", { name: "Send proposal" });
  expect(submit).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Due date for installment 1"), {
    target: { value: "2026-12-09" },
  });
  fireEvent.change(screen.getByLabelText("Due date for installment 2"), {
    target: { value: "2026-12-14" },
  });
  fireEvent.change(screen.getByLabelText("Amount (KES) for installment 1"), {
    target: { value: "400.10" },
  });
  fireEvent.change(screen.getByLabelText("Amount (KES) for installment 2"), {
    target: { value: "500.10" },
  });
  expect(screen.getByText("Add KES 0.05 to match the bill.")).toBeVisible();
  expect(submit).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Amount (KES) for installment 2"), {
    target: { value: "500.15" },
  });
  expect(
    screen.getByText("Installments match the bill balance."),
  ).toBeVisible();
  expect(submit).toBeEnabled();
  fireEvent.click(screen.getByRole("button", { name: "Add installment" }));
  expect(submit).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Remove installment 3" }));
  expect(submit).toBeEnabled();
});

test("shows accepted progress and keeps withdraw controls with awaiting proposals only", async () => {
  rpc.mockImplementationOnce(() => ({
    abortSignal: async () => ({
      data: {
        ...fixture,
        plans: [
          accepted,
          { ...accepted, id: actor, status: "proposed" },
          { ...accepted, id: billId, status: "stale" },
        ],
      },
      error: null,
    }),
  }));
  render(await LandlordPaymentPlans());
  const open = within(screen.getByRole("region", { name: "Open plans" }));
  expect(open.getByText("Accepted")).toBeVisible();
  expect(open.getByText("1 of 2 installments covered")).toBeVisible();
  expect(open.getByText(/Past due since/)).toHaveTextContent("8 Dec 2026");
  expect(open.getByText("Awaiting tenant")).toBeVisible();
  expect(
    open.getAllByRole("button", { name: "Withdraw proposal" }),
  ).toHaveLength(1);
  const history = within(screen.getByRole("region", { name: "Plan history" }));
  expect(history.getByText("No longer available")).toBeVisible();
  expect(
    history.queryByRole("button", { name: "Withdraw proposal" }),
  ).not.toBeInTheDocument();
});

test("preselects an eligible scoped bill reached from a statement", async () => {
  render(
    await LandlordPaymentPlans({
      searchParams: Promise.resolve({ bill: billId }),
    }),
  );
  expect(rpc).toHaveBeenCalledWith("get_rent_payment_plans", {
    p_actor_id: actor,
    p_side: "landlord",
    p_bill_id: billId,
  });
  expect(screen.getByLabelText("Rent bill")).toHaveValue(billId);
  expect(
    screen.getByRole("option", { name: "December 2026 · Unit B2" }),
  ).toBeInTheDocument();
  expect(screen.getByText("KES 900.25", { exact: true })).toBeVisible();
  expect(
    screen.getByRole("link", { name: "View all payment plans" }),
  ).toHaveAttribute("href", "/dashboard/landlord/rent/payment-plans");
});

test("a scoped bill that is missing or belongs elsewhere reaches the same plain empty state", async () => {
  render(
    await LandlordPaymentPlans({
      searchParams: Promise.resolve({ bill: planId }),
    }),
  );
  expect(rpc).toHaveBeenCalledWith("get_rent_payment_plans", {
    p_actor_id: actor,
    p_side: "landlord",
    p_bill_id: planId,
  });
  expect(
    screen.getByText("This bill is unavailable for a new plan."),
  ).toBeVisible();
  expect(screen.queryByLabelText("Rent bill")).not.toBeInTheDocument();
});

test("requires landlord authorization before loading plans and distinguishes failure from an empty list", async () => {
  jest
    .mocked(getCachedUser)
    .mockResolvedValueOnce({ user: null, error: "missing session" });
  await expect(LandlordPaymentPlans()).rejects.toThrow("/login?redirectTo=");
  expect(rpc).not.toHaveBeenCalled();
  rpc.mockImplementationOnce(() => ({
    abortSignal: async () => ({ data: null, error: { message: "private" } }),
  }));
  render(await LandlordPaymentPlans());
  expect(
    screen.getByRole("heading", { name: "Couldn’t load payment plans" }),
  ).toBeVisible();
  expect(screen.queryByText("No open payment plans.")).not.toBeInTheDocument();
  expect(screen.queryByText("private")).not.toBeInTheDocument();
});
