/** @jest-environment node */

import { revalidatePath } from "next/cache";
import { getCachedRoles, getCachedUser } from "@/lib/cache/queries";
import { createAdminClient } from "@/lib/supabase/admin";
import { cancelCreditNote, requestCreditNote } from "./actions";

jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/cache/queries", () => ({
  getCachedUser: jest.fn(),
  getCachedRoles: jest.fn(),
}));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));

const actor = "30000000-0000-4000-8000-000000000001";
const invoice = "30000000-0000-4000-8000-000000000002";
const requestKey = "30000000-0000-4000-8000-000000000003";
const noteId = "30000000-0000-4000-8000-000000000004";
const rpc = jest.fn();
const respond = jest.fn();

function confirmedRequest(amount = "120.15") {
  const form = new FormData();
  form.set("kind", "partial");
  form.set("reason", "billing_error");
  form.set("amount", amount);
  form.set("requestKey", requestKey);
  form.set("consent", "confirmed");
  form.set("p_actor_id", "ignored");
  return form;
}

beforeEach(() => {
  jest.resetAllMocks();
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
  rpc.mockReturnValue({ abortSignal: respond });
});

test("requires precise amount, a supported reason and one explicit confirmation", async () => {
  for (const amount of ["0", "-2", "1e2", "100.001"]) {
    expect(
      await requestCreditNote(invoice, {}, confirmedRequest(amount)),
    ).toHaveProperty("error");
  }
  const unconfirmed = confirmedRequest();
  unconfirmed.delete("consent");
  expect(await requestCreditNote(invoice, {}, unconfirmed)).toHaveProperty(
    "error",
  );
  const duplicate = confirmedRequest();
  duplicate.append("amount", "0.01");
  expect(await requestCreditNote(invoice, {}, duplicate)).toHaveProperty(
    "error",
  );
  const unsupported = confirmedRequest();
  unsupported.set("reason", "unsupported");
  expect(await requestCreditNote(invoice, {}, unsupported)).toHaveProperty(
    "error",
  );
  expect(rpc).not.toHaveBeenCalled();
});

test("uses one scoped request ID across an uncertain write and a safe retry", async () => {
  respond.mockRejectedValueOnce(new Error("unavailable"));
  respond.mockResolvedValueOnce({
    data: { outcome: "requested", note_id: noteId },
    error: null,
  });
  const uncertain = await requestCreditNote(invoice, {}, confirmedRequest());
  expect(uncertain.error).toContain("same request");
  expect(
    await requestCreditNote(invoice, uncertain, confirmedRequest()),
  ).toEqual({ saved: noteId });
  expect(rpc.mock.calls).toEqual(
    Array(2).fill([
      "request_rent_etims_credit_note",
      {
        p_actor_id: actor,
        p_invoice_id: invoice,
        p_kind: "partial",
        p_amount: 120.15,
        p_reason: "billing_error",
        p_request_key: requestKey,
      },
    ]),
  );
  expect(revalidatePath).toHaveBeenCalledWith(
    `/dashboard/landlord/rent/tax-invoices/${invoice}/credit-notes`,
  );
});

test("checks the signed landlord role and reports changed eligibility without a second mutation", async () => {
  jest.mocked(getCachedRoles).mockResolvedValueOnce({
    roles: [{ role: "service_provider", isVerified: true }],
    error: null,
  });
  expect(
    await requestCreditNote(invoice, {}, confirmedRequest()),
  ).toHaveProperty("error");
  expect(rpc).not.toHaveBeenCalled();
  respond.mockResolvedValueOnce({ data: { outcome: "stale" }, error: null });
  expect(
    await requestCreditNote(invoice, {}, confirmedRequest()),
  ).toMatchObject({ refresh: true });
  expect(revalidatePath).not.toHaveBeenCalled();
});

test("only confirms cancellation when the scoped RPC changes the exact note", async () => {
  respond.mockResolvedValueOnce({
    data: { outcome: "conflict", note_id: noteId },
    error: null,
  });
  expect(
    await cancelCreditNote(invoice, noteId, {}, new FormData()),
  ).toHaveProperty("error");
  expect(revalidatePath).not.toHaveBeenCalled();
  respond.mockResolvedValueOnce({
    data: { outcome: "cancelled", note_id: noteId },
    error: null,
  });
  expect(await cancelCreditNote(invoice, noteId, {}, new FormData())).toEqual({
    saved: noteId,
  });
  expect(rpc).toHaveBeenLastCalledWith("cancel_rent_etims_credit_note", {
    p_actor_id: actor,
    p_note_id: noteId,
  });
});
