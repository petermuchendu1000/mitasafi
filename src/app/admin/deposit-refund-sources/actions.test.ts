/** @jest-environment node */

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/identity/require-admin";
import { createAdminClient } from "@/lib/supabase/admin";
import { reviewDepositRefundSource } from "./actions";
import { refundSourcesPath } from "./source-view";

jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/identity/require-admin", () => ({ requireAdmin: jest.fn() }));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));

const operator = "31613737-ef51-49cc-b153-43da32a87e37";
const landlordId = "59e3c64d-a7b6-426f-a758-5b3d9f7ececb";
const merchantId = "61a07561-69b9-4b8e-b3dd-e51f207ef453";
const sourceId = "2465661c-ece1-4522-b832-9acdb4253c4a";
const verification = { action: "verify", landlordId, sourceId: null } as const;
const suspension = {
  action: "suspend",
  landlordId,
  sourceId,
  merchantId,
} as const;
const rpc = jest.fn();
const abortSignal = jest.fn();

function verificationForm() {
  const form = new FormData();
  form.set("merchant", merchantId.toUpperCase());
  form.set("reference", "CASE-412.A");
  form.set("confirm", "yes");
  form.set("actor", "untrusted");
  return form;
}

beforeEach(() => {
  jest.clearAllMocks();
  jest
    .mocked(requireAdmin)
    .mockResolvedValue({ userId: operator, error: null });
  jest
    .mocked(createAdminClient)
    .mockReturnValue({ rpc } as unknown as ReturnType<
      typeof createAdminClient
    >);
  rpc.mockReturnValue({ abortSignal });
  abortSignal.mockResolvedValue({
    data: { outcome: "verified", id: sourceId },
    error: null,
  });
});

it("verifies only the supplied merchant and evidence with the authenticated operator", async () => {
  expect(
    await reviewDepositRefundSource(verification, {}, verificationForm()),
  ).toEqual({ success: "Funding account verified." });
  expect(rpc).toHaveBeenCalledWith("review_lease_deposit_refund_source", {
    p_actor_id: operator,
    p_landlord_id: landlordId,
    p_merchant_id: merchantId,
    p_action: "verify",
    p_verification_reference: "CASE-412.A",
  });
  expect(revalidatePath).toHaveBeenCalledWith(refundSourcesPath);
});

it("denies an ordinary account before contacting the service RPC", async () => {
  jest
    .mocked(requireAdmin)
    .mockResolvedValue({ userId: null, error: "Admin access required." });
  expect(
    await reviewDepositRefundSource(verification, {}, verificationForm()),
  ).toHaveProperty("error");
  expect(createAdminClient).not.toHaveBeenCalled();
});

it.each([
  ["reference", "pp_live_example_not_a_reference"],
  ["reference", "PP_TEST_example_not_a_reference"],
  ["reference", "whsec_example_not_a_reference"],
  ["reference", "https://example.test/ticket"],
  ["merchant", "not-a-uuid"],
  ["confirm", "no"],
])("rejects invalid %s before the RPC", async (field, value) => {
  const form = verificationForm();
  form.set(field, value);
  expect(
    await reviewDepositRefundSource(verification, {}, form),
  ).toHaveProperty("error");
  expect(rpc).not.toHaveBeenCalled();
});

it("suspends the exact selected source and accepts an idempotent replay", async () => {
  abortSignal.mockResolvedValue({
    data: { outcome: "duplicate", id: sourceId },
    error: null,
  });
  expect(
    await reviewDepositRefundSource(suspension, {}, verificationForm()),
  ).toEqual({ success: "Funding account suspended." });
  expect(rpc).toHaveBeenCalledWith("review_lease_deposit_refund_source", {
    p_actor_id: operator,
    p_landlord_id: landlordId,
    p_merchant_id: merchantId,
    p_action: "suspend",
    p_expected_source_id: sourceId,
  });
});

it("requires the exact previous association for restoration and surfaces a conflict", async () => {
  abortSignal.mockResolvedValue({ data: { outcome: "conflict" }, error: null });
  expect(
    await reviewDepositRefundSource(
      { ...verification, sourceId },
      {},
      verificationForm(),
    ),
  ).toMatchObject({
    error: expect.stringMatching(/refresh/i),
  });
  expect(rpc).toHaveBeenCalledWith(
    "review_lease_deposit_refund_source",
    expect.objectContaining({
      p_expected_source_id: sourceId,
    }),
  );
  expect(revalidatePath).not.toHaveBeenCalled();
});
