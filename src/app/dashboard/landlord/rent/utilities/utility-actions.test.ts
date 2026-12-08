/** @jest-environment node */

import { revalidatePath } from "next/cache";
import { getCachedRoles, getCachedUser } from "@/lib/cache/queries";
import { createAdminClient } from "@/lib/supabase/admin";
import { issueUtilityInvoice, voidUtilityInvoice } from "./utility-actions";
import { utilityDraft } from "./utility-draft";

jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/cache/queries", () => ({
  getCachedUser: jest.fn(),
  getCachedRoles: jest.fn(),
}));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));

const actor = "30000000-0000-4000-8000-000000000001";
const lease = "30000000-0000-4000-8000-000000000002";
const invoice = "30000000-0000-4000-8000-000000000003";
const rpc = jest.fn();
const result = jest.fn();

function issueForm(fields: Record<string, string> = {}) {
  const form = new FormData();
  Object.entries({
    lease,
    category: "water",
    mode: "metered",
    period: "2026-11",
    dueOn: "2026-11-24",
    previous: "100",
    current: "101.005",
    rate: "1",
    p_actor_id: "ignored",
    ...fields,
  }).forEach(([key, value]) => form.set(key, value));
  return form;
}

beforeEach(() => {
  jest.resetAllMocks();
  jest.useFakeTimers().setSystemTime(new Date("2026-12-08T20:30:00Z"));
  jest
    .mocked(getCachedUser)
    .mockResolvedValue({ user: { id: actor }, error: null } as Awaited<
      ReturnType<typeof getCachedUser>
    >);
  jest.mocked(getCachedRoles).mockResolvedValue({
    roles: [{ role: "landlord", isVerified: false }],
    error: null,
  });
  jest
    .mocked(createAdminClient)
    .mockReturnValue({ rpc } as unknown as ReturnType<
      typeof createAdminClient
    >);
  rpc.mockReturnValue({ abortSignal: result });
});

afterEach(() => jest.useRealTimers());

test("computes decimal meter charges with positive half-up rounding and bounded inputs", () => {
  expect(
    utilityDraft("water", "metered", {
      previous: "100",
      current: "101.005",
      rate: "1",
    }),
  ).toEqual({
    amount: 1.01,
    usage: 1.005,
    terms: { previous: 100, current: 101.005, rate: 1 },
  });
  expect(
    utilityDraft("electricity", "metered", {
      previous: "0",
      current: "10000000",
      rate: "10000000",
    }),
  ).toBeNull();
  expect(
    utilityDraft("water", "metered", {
      previous: "10",
      current: "9.999",
      rate: "5",
    }),
  ).toBeNull();
  expect(
    utilityDraft("garbage", "metered", {
      previous: "1",
      current: "2",
      rate: "5",
    }),
  ).toBeNull();
  expect(utilityDraft("internet", "fixed", { amount: "10000000.00" })).toEqual({
    amount: 10_000_000,
    terms: { amount: 10_000_000 },
  });
  expect(utilityDraft("internet", "fixed", { amount: "1e2" })).toBeNull();
});

test("issues precise terms for the signed landlord and refreshes both utility views", async () => {
  result.mockResolvedValueOnce({
    data: { outcome: "issued", id: invoice },
    error: null,
  });
  expect(await issueUtilityInvoice({}, issueForm())).toEqual({
    saved: invoice,
  });
  expect(rpc).toHaveBeenCalledWith("issue_utility_invoice", {
    p_actor_id: actor,
    p_lease_id: lease,
    p_category: "water",
    p_period: "2026-11-01",
    p_due_on: "2026-11-24",
    p_terms: { previous: 100, current: 101.005, rate: 1 },
  });
  expect(revalidatePath).toHaveBeenCalledWith(
    "/dashboard/landlord/rent/utilities",
  );
  expect(revalidatePath).toHaveBeenCalledWith("/dashboard/rent/utilities");
});

test("rejects unsupported billing periods, inaccurate charges and duplicate input values", async () => {
  const duplicate = issueForm();
  duplicate.append("current", "200");
  for (const form of [
    duplicate,
    issueForm({ period: "2027-01" }),
    issueForm({ dueOn: "2026-10-31" }),
    issueForm({ dueOn: "2027-12-08" }),
    issueForm({ category: "internet" }),
    issueForm({ current: "100.00001" }),
    issueForm({ mode: "fixed", amount: "0.99" }),
  ]) {
    expect(await issueUtilityInvoice({}, form)).toHaveProperty("error");
  }
  expect(rpc).not.toHaveBeenCalled();
});

test("uses a scoped cancellation and gives a reload path when an invoice is already present", async () => {
  result.mockResolvedValueOnce({ data: { outcome: "duplicate" }, error: null });
  expect(await issueUtilityInvoice({}, issueForm())).toMatchObject({
    reload: true,
    error: expect.stringContaining("already exists"),
  });
  result.mockResolvedValueOnce({
    data: { outcome: "conflict", id: invoice },
    error: null,
  });
  expect(await voidUtilityInvoice(invoice, {}, new FormData())).toHaveProperty(
    "reload",
    true,
  );
  expect(revalidatePath).not.toHaveBeenCalled();
  result.mockResolvedValueOnce({
    data: { outcome: "void", id: invoice },
    error: null,
  });
  expect(await voidUtilityInvoice(invoice, {}, new FormData())).toEqual({
    saved: invoice,
  });
  expect(rpc).toHaveBeenLastCalledWith("void_utility_invoice", {
    p_actor_id: actor,
    p_invoice_id: invoice,
  });
});

test("checks the landlord role before mutating", async () => {
  jest.mocked(getCachedRoles).mockResolvedValueOnce({
    roles: [{ role: "service_provider", isVerified: false }],
    error: null,
  });
  expect(await issueUtilityInvoice({}, issueForm())).toHaveProperty("error");
  expect(rpc).not.toHaveBeenCalled();
});
