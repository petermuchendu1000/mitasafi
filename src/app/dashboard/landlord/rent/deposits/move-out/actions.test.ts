/** @jest-environment node */
import { revalidatePath } from "next/cache";
import { getCachedRoles, getCachedUser } from "@/lib/cache/queries";
import { createAdminClient } from "@/lib/supabase/admin";
import { postMoveOutDeductions, publishMoveOutStatement } from "./actions";

jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/cache/queries", () => ({
  getCachedUser: jest.fn(),
  getCachedRoles: jest.fn(),
}));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));

const owner = "30000000-0000-4000-8000-000000000001";
const lease = "30000000-0000-4000-8000-00000000000a";
const prior = "30000000-0000-4000-8000-000000000004";
const id = "30000000-0000-4000-8000-000000000005";
const draftScope = "7".repeat(64);
const draft = {
  lease,
  draftScope,
  previous: prior,
  held: 200.25,
  items: [
    {
      category: "repairs",
      description: " Replace one key ",
      amount: 0.25,
      evidence_reference: "JOB-1",
    },
  ],
  note: " Updated amount ",
};
const rpc = jest.fn();
const respond = jest.fn();

function submit(value: unknown = draft) {
  const form = new FormData();
  form.set("statement", JSON.stringify(value));
  return publishMoveOutStatement({}, form);
}

beforeEach(() => {
  jest.resetAllMocks();
  jest
    .mocked(getCachedUser)
    .mockResolvedValue({ user: { id: owner }, error: null } as Awaited<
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
  rpc.mockReturnValue({ abortSignal: respond });
});

test.each(["proposed", "duplicate"])(
  "publishes an exact revision for the authenticated landlord and accepts %s",
  async (outcome) => {
    respond.mockResolvedValue({ data: { outcome, id }, error: null });
    expect(await submit({ ...draft, actor: prior })).toEqual({ success: true });
    expect(rpc).toHaveBeenCalledWith("publish_lease_move_out_settlement", {
      p_actor_id: owner,
      p_lease_id: lease,
      p_draft_scope: draftScope,
      p_expected_held: 200.25,
      p_previous_id: prior,
      p_items: [
        {
          category: "repairs",
          description: "Replace one key",
          amount: 0.25,
          evidence_reference: "JOB-1",
        },
      ],
      p_note: "Updated amount",
    });
    expect(revalidatePath).toHaveBeenCalledWith(
      "/dashboard/landlord/rent/deposits/move-out",
    );
    expect(revalidatePath).toHaveBeenCalledWith(
      "/dashboard/rent/deposits/move-out",
    );
  },
);

test("offers a refresh when held funds change and fails closed for foreign roles and excess deductions", async () => {
  respond.mockResolvedValue({ data: { outcome: "changed" }, error: null });
  expect((await submit({ ...draft, previous: "", items: [] })).error).toMatch(
    /lease or deposit details changed/,
  );
  expect((await submit({ ...draft, held: 0.01 })).error).toMatch(/exceed/);
  expect(
    (await submit({ ...draft, draftScope: "7".repeat(63) })).error,
  ).toMatch(/Check the deductions/);
  jest.mocked(getCachedRoles).mockResolvedValue({ roles: [], error: null });
  expect((await submit()).error).toMatch(/Sign in as the landlord/);
  expect(rpc).toHaveBeenCalledTimes(1);
  expect(revalidatePath).not.toHaveBeenCalled();
});

test.each(["posted", "duplicate"])(
  "records only the immutable statement for the current landlord on %s",
  async (outcome) => {
    respond.mockResolvedValue({
      data: { outcome, statement_id: id },
      error: null,
    });
    const form = new FormData();
    form.set("statement", id);
    form.set("amount", "8000");
    expect(await postMoveOutDeductions({}, form)).toEqual({ success: true });
    expect(rpc).toHaveBeenCalledWith("post_lease_deposit_deductions", {
      p_actor_id: owner,
      p_statement_id: id,
    });
    expect(revalidatePath).toHaveBeenCalledTimes(4);
  },
);

test("reports stale data and declines an ambiguous statement or non-landlord action", async () => {
  respond.mockResolvedValue({ data: { outcome: "changed" }, error: null });
  const form = new FormData();
  form.set("statement", id);
  expect((await postMoveOutDeductions({}, form)).error).toMatch(
    /current deposit and payment/,
  );
  jest.mocked(getCachedRoles).mockResolvedValue({ roles: [], error: null });
  expect((await postMoveOutDeductions({}, form)).error).toMatch(
    /Sign in as the landlord/,
  );
  form.append("statement", prior);
  expect((await postMoveOutDeductions({}, form)).error).toMatch(
    /Refresh the agreed statement/,
  );
  expect(rpc).toHaveBeenCalledTimes(1);
  expect(revalidatePath).not.toHaveBeenCalled();
});
