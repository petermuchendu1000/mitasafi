/** @jest-environment node */

import { revalidatePath } from "next/cache";
import { getCachedRoles, getCachedUser } from "@/lib/cache/queries";
import { createAdminClient } from "@/lib/supabase/admin";
import { proposePlan, withdrawPlan } from "./actions";

jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/cache/queries", () => ({
  getCachedUser: jest.fn(),
  getCachedRoles: jest.fn(),
}));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));

const actor = "30000000-0000-4000-8000-000000000001";
const billId = "30000000-0000-4000-8000-000000000002";
const planId = "30000000-0000-4000-8000-000000000003";
const rpc = jest.fn();
const respond = jest.fn();

function draft(
  firstDate = "2027-01-01",
  secondDate = "2027-01-05",
  firstAmount = "150.20",
) {
  const form = new FormData();
  form.set("billId", billId);
  form.set("p_actor_id", "ignored");
  form.append("dueOn", firstDate);
  form.append("dueOn", secondDate);
  form.append("amount", firstAmount);
  form.append("amount", "300.11");
  return form;
}

beforeEach(() => {
  jest.resetAllMocks();
  jest.useFakeTimers().setSystemTime(new Date("2026-12-31T21:05:00Z"));
  jest
    .mocked(getCachedUser)
    .mockResolvedValue({ user: { id: actor }, error: null } as Awaited<
      ReturnType<typeof getCachedUser>
    >);
  jest
    .mocked(getCachedRoles)
    .mockResolvedValue({
      roles: [{ role: "landlord", isVerified: true }],
      error: null,
    });
  rpc.mockReturnValue({ abortSignal: respond });
  jest
    .mocked(createAdminClient)
    .mockReturnValue({ rpc } as unknown as ReturnType<
      typeof createAdminClient
    >);
});

afterEach(() => jest.useRealTimers());

test("proposes a cent-precise schedule for the signed portfolio and refreshes each party", async () => {
  respond.mockResolvedValue({
    data: { outcome: "proposed", plan_id: planId },
    error: null,
  });
  expect(await proposePlan({}, draft())).toEqual({ saved: billId });
  expect(rpc).toHaveBeenCalledWith("propose_rent_payment_plan", {
    p_actor_id: actor,
    p_bill_id: billId,
    p_installments: [
      { due_on: "2027-01-01", amount: 150.2 },
      { due_on: "2027-01-05", amount: 300.11 },
    ],
  });
  expect(revalidatePath).toHaveBeenCalledWith(
    "/dashboard/landlord/rent/payment-plans",
  );
  expect(revalidatePath).toHaveBeenCalledWith("/dashboard/rent/payment-plans");
});

test("rejects invalid dates, same-day installments, sub-shilling and excess precision before writing", async () => {
  for (const form of [
    draft("2026-12-31"),
    draft("2027-01-05", "2027-01-05"),
    draft("2027-01-01", "2028-01-02"),
    draft(undefined, undefined, "0.99"),
    draft(undefined, undefined, "200.009"),
    draft(undefined, undefined, "1e4"),
  ]) {
    expect(await proposePlan({}, form)).toHaveProperty("error");
  }
  expect(rpc).not.toHaveBeenCalled();
});

test("blocks other roles and reports a changed balance returned by the database", async () => {
  jest
    .mocked(getCachedRoles)
    .mockResolvedValueOnce({
      roles: [{ role: "service_provider", isVerified: true }],
      error: null,
    });
  expect(await proposePlan({}, draft())).toHaveProperty("error");
  expect(rpc).not.toHaveBeenCalled();
  respond.mockResolvedValue({ data: { outcome: "stale" }, error: null });
  expect(await proposePlan({}, draft())).toMatchObject({
    error: expect.stringContaining("current bill balance"),
  });
  expect(revalidatePath).not.toHaveBeenCalled();
});

test("withdraws only the exact proposal supplied by the owner view", async () => {
  respond.mockResolvedValueOnce({
    data: { outcome: "withdrawn", plan_id: planId },
    error: null,
  });
  expect(await withdrawPlan(planId, {}, new FormData())).toEqual({
    saved: planId,
  });
  expect(rpc).toHaveBeenCalledWith("decide_rent_payment_plan", {
    p_actor_id: actor,
    p_plan_id: planId,
    p_action: "withdraw",
  });
  respond.mockResolvedValueOnce({
    data: { outcome: "stale", plan_id: planId },
    error: null,
  });
  expect(await withdrawPlan(planId, {}, new FormData())).toHaveProperty(
    "error",
  );
});
