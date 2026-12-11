/** @jest-environment node */

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/identity/require-admin";
import { getProviderPayoutAccount, getProviderPayoutDispatchAccount } from "@/lib/payments/provider-payout-config";
import { createAdminClient } from "@/lib/supabase/admin";
import { reviewProviderPayout, updateProviderPayoutDispatch } from "./actions";

jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/identity/require-admin", () => ({ requireAdmin: jest.fn() }));
jest.mock("@/lib/payments/provider-payout-config", () => ({
  getProviderPayoutAccount: jest.fn(), getProviderPayoutDispatchAccount: jest.fn(),
}));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));

const id = "2465661c-ece1-4522-b832-9acdb4253c4a";
const adminId = "31613737-ef51-49cc-b153-43da32a87e37";
const version = "2026-12-07T10:00:00.000002+00:00";
const rpc = jest.fn();
const account = {
  merchantId: "merchant", channelId: "channel", dispatchKeyId: "dispatch-key-id", readKeyId: "read-key-id",
  dispatchApiKey: "private-dispatch-credential", readApiKey: "private-read-credential",
};

function dispatchForm(confirmed = true) {
  const form = new FormData();
  if (confirmed) form.set("dispatchConfirmed", "yes");
  form.set("adminId", "some other user");
  form.set("p_merchant_id", "untrusted merchant");
  return form;
}

function reviewForm(action = "record_paid") {
  const form = new FormData();
  form.set("action", action);
  form.set("evidenceReference", action === "record_paid" ? "uak1bc5d6e" : "case-1234");
  form.set("amount", "1420.50");
  form.set("destination", "0527");
  form.set("statementConfirmed", "yes");
  form.set("reason", "Matched to the business statement.");
  form.set("adminId", "some other user");
  return form;
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(requireAdmin).mockResolvedValue({ userId: adminId, error: null });
  jest.mocked(createAdminClient).mockReturnValue({ rpc } as unknown as ReturnType<typeof createAdminClient>);
  jest.mocked(getProviderPayoutDispatchAccount).mockReturnValue(account);
  jest.mocked(getProviderPayoutAccount).mockReturnValue(account);
  rpc.mockResolvedValue({ data: "record_paid", error: null });
});

test("calls only the audited payout RPC using the active admin identity and normalized evidence", async () => {
  const result = await reviewProviderPayout(id, version, reviewForm());
  expect(result.status).toBe("saved");
  expect(rpc).toHaveBeenCalledWith("review_provider_payout", {
    p_payout_id: id,
    p_admin_id: adminId,
    p_expected_updated_at: version,
    p_action: "record_paid",
    p_reason: "Matched to the business statement.",
    p_evidence_reference: "UAK1BC5D6E",
    p_amount: 1420.5,
    p_destination_last_four: "0527",
    p_statement_confirmed: true,
  });
  expect(revalidatePath).toHaveBeenCalledWith("/dashboard/provider/earnings");
  expect(revalidatePath).toHaveBeenCalledWith(`/admin/payouts/${id}`);
});

test("denies an ordinary account before creating a service client", async () => {
  jest.mocked(requireAdmin).mockResolvedValue({ userId: null, error: "Admin access required." });
  expect(await reviewProviderPayout(id, version, reviewForm())).toMatchObject({ status: "error" });
  expect(createAdminClient).not.toHaveBeenCalled();
});

test.each([
  ["record_no_transfer", "evidenceReference", "AB-01-23-45678"],
  ["record_paid", "amount", "1420.501"],
  ["record_no_transfer", "statementConfirmed", "no"],
  ["record_paid", "reason", "The customer wrote to someone@example.test."],
  ["record_paid", "destination", "254712000527"],
])("rejects invalid evidence for %s without a write (%s)", async (action, field, invalid) => {
  const form = reviewForm(action);
  form.set(field, invalid);
  expect(await reviewProviderPayout(id, version, form)).toMatchObject({ status: "error" });
  expect(rpc).not.toHaveBeenCalled();
});

test("does not forward evidence from the note form", async () => {
  rpc.mockResolvedValue({ data: "add_note", error: null });
  await reviewProviderPayout(id, version, reviewForm("add_note"));
  expect(rpc).toHaveBeenCalledWith("review_provider_payout", expect.objectContaining({
    p_evidence_reference: null, p_amount: null, p_destination_last_four: null, p_statement_confirmed: false,
  }));
  expect(revalidatePath).not.toHaveBeenCalledWith("/dashboard/provider/earnings");
});

test("surfaces a stale review and avoids misleading revalidation", async () => {
  rpc.mockResolvedValue({ data: "conflict", error: null });
  expect(await reviewProviderPayout(id, version, reviewForm())).toMatchObject({ status: "stale" });
  expect(revalidatePath).not.toHaveBeenCalled();
});

test("queues using only configured account IDs and the actual admin and payout version", async () => {
  rpc.mockResolvedValue({ data: { outcome: "queued" }, error: null });
  expect(await updateProviderPayoutDispatch(id, version, "queue", dispatchForm())).toMatchObject({ status: "saved" });
  expect(rpc).toHaveBeenCalledWith("queue_provider_payout_dispatch", {
    p_payout_id: id, p_admin_id: adminId, p_expected_updated_at: version,
    p_merchant_id: account.merchantId, p_channel_id: account.channelId,
    p_dispatch_key_id: account.dispatchKeyId, p_read_key_id: account.readKeyId,
  });
  expect(revalidatePath).toHaveBeenCalledWith("/dashboard/provider/earnings");
});

test("requires an authenticated admin, explicit confirmation and enabled dispatch before queuing", async () => {
  await expect(updateProviderPayoutDispatch(id, version, "queue", dispatchForm(false))).resolves.toMatchObject({ status: "error" });
  jest.mocked(getProviderPayoutDispatchAccount).mockReturnValue(null);
  await expect(updateProviderPayoutDispatch(id, version, "queue", dispatchForm())).resolves.toMatchObject({ status: "stale" });
  jest.mocked(requireAdmin).mockResolvedValue({ userId: null, error: "No access" });
  await expect(updateProviderPayoutDispatch(id, version, "queue", dispatchForm())).resolves.toMatchObject({ status: "error" });
  expect(rpc).not.toHaveBeenCalled();
});

test("can cancel an unstarted dispatch after sending is paused", async () => {
  jest.mocked(getProviderPayoutDispatchAccount).mockReturnValue(null);
  rpc.mockResolvedValue({ data: { outcome: "cancelled" }, error: null });
  const result = await updateProviderPayoutDispatch(id, version, "cancel", dispatchForm());
  expect(result).toMatchObject({ status: "saved", message: expect.stringContaining("stays reserved") });
  expect(rpc).toHaveBeenCalledWith("cancel_provider_payout_dispatch", {
    p_payout_id: id, p_admin_id: adminId, p_expected_updated_at: version,
  });
});

test("rechecks evidence without enqueueing a new transfer when sending is paused", async () => {
  jest.mocked(getProviderPayoutDispatchAccount).mockReturnValue(null);
  rpc.mockResolvedValue({ data: { outcome: "queued" }, error: null });
  expect(await updateProviderPayoutDispatch(id, version, "recheck", dispatchForm(false))).toMatchObject({ status: "saved" });
  expect(rpc).toHaveBeenCalledTimes(1);
  expect(rpc).toHaveBeenCalledWith("request_provider_payout_recheck", {
    p_payout_id: id, p_admin_id: adminId, p_expected_updated_at: version,
  });
});

test("does not confirm a stale dispatch or an attempted manual action on an automated payout", async () => {
  rpc.mockResolvedValueOnce({ data: { outcome: "stale" }, error: null });
  expect(await updateProviderPayoutDispatch(id, version, "cancel", dispatchForm())).toMatchObject({ status: "stale" });
  rpc.mockResolvedValueOnce({ data: null, error: { code: "55000" } });
  expect(await reviewProviderPayout(id, version, reviewForm())).toMatchObject({ status: "stale" });
  expect(revalidatePath).not.toHaveBeenCalled();
});
