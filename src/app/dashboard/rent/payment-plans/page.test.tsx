import { fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { decidePaymentPlan } from "./actions";
import PaymentPlansPage from "./page";

jest.mock("server-only", () => ({}));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(path);
  },
}));
jest.mock("@/components/landing/home-font", () => ({
  homeFont: { variable: "font" },
}));
jest.mock("@/components/dashboard/services", () => ({
  CustomerDashboardShell: ({ children }: { children: ReactNode }) => (
    <main>{children}</main>
  ),
}));
jest.mock("@/lib/services/dashboard", () => ({
  getCustomerUnreadMessageCount: jest.fn(async () => 0),
}));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));
jest.mock("@/lib/supabase/server", () => ({ createClient: jest.fn() }));

const actorId = "e041bf7e-1221-4d67-919f-21e4526f79cd";
const id = "c84abcc4-51c5-449c-bba3-6498386f43fb";
const billId = "3f92bd4a-46e3-42d0-8646-3f31ac45ef98";
const leaseId = "7cde4c40-7d9a-42c5-a030-5c3e54a1e1d2";
const plan = {
  id,
  bill_id: billId,
  lease_id: leaseId,
  period: "2026-11",
  unit_label: "B3",
  status: "proposed",
  created_at: "2026-12-07T21:17:02+00:00",
  balance: 9000.25,
  installments: [
    { due_on: "2026-12-09", amount: 4000.25, remaining: 4000.25 },
    { due_on: "2026-12-16", amount: 5000, remaining: 5000 },
  ],
};
const rpc = jest.fn();
const abortSignal = jest.fn();
const getUser = jest.fn();
const abortTimeout = Object.getOwnPropertyDescriptor(AbortSignal, "timeout");
const result = (plans: unknown[]) => ({
  error: null,
  data: { today: "2026-12-08", plans, eligible_bills: [] },
});

beforeEach(() => {
  jest.clearAllMocks();
  rpc.mockReturnValue({ abortSignal });
  abortSignal.mockReset().mockResolvedValue(result([plan]));
  getUser.mockResolvedValue({
    error: null,
    data: { user: { id: actorId, email: "tenant@example.invalid" } },
  });
  jest.mocked(createClient).mockResolvedValue({
    auth: { getUser },
    from: () => ({
      select: () => ({
        eq: () => ({ maybeSingle: async () => ({ data: null }) }),
      }),
    }),
  } as unknown as Awaited<ReturnType<typeof createClient>>);
  jest
    .mocked(createAdminClient)
    .mockReturnValue({ rpc } as unknown as ReturnType<
      typeof createAdminClient
    >);
});

beforeAll(() => {
  Object.defineProperty(AbortSignal, "timeout", {
    configurable: true,
    value: () => new AbortController().signal,
  });
});

afterAll(() => {
  if (abortTimeout) Object.defineProperty(AbortSignal, "timeout", abortTimeout);
  else Reflect.deleteProperty(AbortSignal, "timeout");
});

test("scopes a proposal to the signed-in tenant, shows the schedule, and submits an explicit acceptance", async () => {
  abortSignal.mockResolvedValueOnce(result([plan])).mockResolvedValueOnce({
    data: { outcome: "accepted", plan_id: id },
    error: null,
  });
  render(
    await PaymentPlansPage({ searchParams: Promise.resolve({ bill: billId }) }),
  );
  expect(rpc.mock.calls).toEqual([
    [
      "get_rent_payment_plans",
      { p_actor_id: actorId, p_side: "tenant", p_bill_id: billId },
    ],
  ]);
  expect(
    screen.getByRole("heading", { name: "November 2026 rent" }),
  ).toBeVisible();
  expect(screen.getByText("Ready to review")).toBeVisible();
  expect(screen.getByText(/You approve each payment in M-Pesa/)).toBeVisible();
  const schedule = screen.getByRole("list", {
    name: "November 2026 payment schedule",
  });
  expect(within(schedule).getAllByRole("listitem")).toHaveLength(2);
  expect(within(schedule).getByText("9 Dec 2026")).toBeVisible();
  expect(within(schedule).getByText("KES 4,000.25")).toBeVisible();
  expect(
    screen.queryByRole("link", { name: /Pay next installment/ }),
  ).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Decline" })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Accept plan" }));
  expect(await screen.findByText("Plan accepted.")).toBeVisible();
  expect(rpc).toHaveBeenLastCalledWith("decide_rent_payment_plan", {
    p_actor_id: actorId,
    p_plan_id: id,
    p_action: "accept",
  });
  expect(revalidatePath).toHaveBeenCalledWith("/dashboard/rent");
}, 25_000);

test("shows the earliest unpaid installment and links to the exact lease and bill period", async () => {
  abortSignal.mockResolvedValue(
    result([
      {
        ...plan,
        status: "accepted",
        balance: 5000,
        installments: [
          { ...plan.installments[0], remaining: 0 },
          plan.installments[1],
        ],
      },
    ]),
  );
  render(await PaymentPlansPage({}));
  expect(screen.getByText("Covered")).toBeVisible();
  expect(screen.getByText("Up next")).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "Accept plan" }),
  ).not.toBeInTheDocument();
  expect(
    screen.getByRole("link", {
      name: /Pay next installment for November 2026/,
    }),
  ).toHaveAttribute(
    "href",
    `/dashboard/rent?lease=${leaseId}&period=2026-11#rent-payment-heading`,
  );
});

test("retains the decision history and offers no payment action on a completed plan", async () => {
  abortSignal.mockResolvedValue(
    result([
      {
        ...plan,
        status: "complete",
        balance: 0,
        installments: plan.installments.map((item) => ({
          ...item,
          remaining: 0,
        })),
      },
    ]),
  );
  render(await PaymentPlansPage({}));
  expect(screen.getByText("Complete")).toBeVisible();
  expect(screen.getAllByText("Covered")).toHaveLength(2);
  expect(
    screen.queryByRole("link", { name: /Pay next installment/ }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Decline" }),
  ).not.toBeInTheDocument();
});

test("distinguishes an empty filtered record from an unavailable service", async () => {
  abortSignal
    .mockResolvedValueOnce(result([]))
    .mockResolvedValueOnce({ data: null, error: { message: "private" } });
  const view = render(
    await PaymentPlansPage({ searchParams: Promise.resolve({ bill: billId }) }),
  );
  expect(
    screen.getByRole("heading", { name: "No plan for this bill" }),
  ).toBeVisible();
  expect(
    screen.getByRole("link", { name: "All payment plans" }),
  ).toHaveAttribute("href", "/dashboard/rent/payment-plans");
  view.unmount();
  render(await PaymentPlansPage({}));
  expect(
    screen.getByRole("heading", { name: "Couldn’t load payment plans" }),
  ).toBeVisible();
  expect(screen.getByRole("link", { name: "Try again" })).toHaveAttribute(
    "href",
    "/dashboard/rent/payment-plans",
  );
});

test("declines explicitly and reports a changed offer without a hidden second mutation", async () => {
  const form = new FormData();
  form.set("decision", "decline");
  abortSignal.mockResolvedValueOnce({
    data: { outcome: "declined", plan_id: id },
    error: null,
  });
  expect(await decidePaymentPlan(id, {}, form)).toEqual({
    decision: "declined",
  });
  expect(rpc).toHaveBeenLastCalledWith("decide_rent_payment_plan", {
    p_actor_id: actorId,
    p_plan_id: id,
    p_action: "decline",
  });
  abortSignal.mockResolvedValueOnce({
    data: { outcome: "stale", plan_id: id },
    error: null,
  });
  form.set("decision", "accept");
  expect(await decidePaymentPlan(id, {}, form)).toEqual({
    error:
      "This offer has changed or expired. Ask your landlord for a new plan.",
  });
  expect(rpc).toHaveBeenCalledTimes(2);
});

test("requires a signed-in actor and rejects repeated or forged form fields", async () => {
  getUser.mockResolvedValue({ data: { user: null }, error: null });
  await expect(
    PaymentPlansPage({ searchParams: Promise.resolve({ bill: billId }) }),
  ).rejects.toThrow(
    encodeURIComponent(`/dashboard/rent/payment-plans?bill=${billId}`),
  );
  const form = new FormData();
  form.set("decision", "accept");
  expect(await decidePaymentPlan(id, {}, form)).toEqual({
    error: "Sign in to respond to this plan.",
  });
  form.append("decision", "decline");
  expect(await decidePaymentPlan(id, {}, form)).toEqual({
    error: "Choose whether to accept or decline this plan.",
  });
  expect(rpc).not.toHaveBeenCalled();
});
