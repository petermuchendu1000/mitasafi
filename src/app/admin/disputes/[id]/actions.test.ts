/** @jest-environment node */

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/identity/require-admin";
import { createAdminClient } from "@/lib/supabase/admin";
import { reviewDispute, saveRefundReview } from "./actions";

jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/identity/require-admin", () => ({ requireAdmin: jest.fn() }));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));

const adminId = "0deb38b1-adae-474d-b271-fdfa95c4e207";
const disputeId = "1deb38b1-adae-474d-b271-fdfa95c4e207";
const version = "2026-12-07T08:00:00.012345+00:00";
const rpc = jest.fn();

function save(decision: string, outcome = "", id = disputeId) {
  const form = new FormData();
  form.set("decision", decision);
  form.set("resolution", outcome);
  form.set("p_admin_id", "Form data must never supply the admin actor");
  return reviewDispute(id, version, { status: "idle", message: "" }, form);
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(requireAdmin).mockResolvedValue({ userId: adminId, error: null });
  jest
    .mocked(createAdminClient)
    .mockReturnValue({ rpc } as unknown as ReturnType<
      typeof createAdminClient
    >);
  rpc.mockResolvedValue({ data: true, error: null });
});

test("rejects invalid decisions and missing outcomes before using the admin client", async () => {
  expect((await save("refund", "A note")).status).toBe("error");
  expect((await save("resolve", " ")).status).toBe("error");
  expect((await save("close", "a".repeat(1001))).status).toBe("error");
  expect((await save("investigate", "", "invalid")).status).toBe("error");
  expect(createAdminClient).not.toHaveBeenCalled();
});

test("blocks an unauthorized reviewer", async () => {
  jest
    .mocked(requireAdmin)
    .mockResolvedValue({ userId: null, error: "Admin access required." });
  expect((await save("investigate")).status).toBe("error");
  expect(createAdminClient).not.toHaveBeenCalled();
});

test("saves the decision and revalidates both booking participants’ pages", async () => {
  expect(
    (await save("resolve", "  The provider completed the agreed rework. "))
      .status,
  ).toBe("saved");
  expect(rpc).toHaveBeenCalledWith("review_booking_dispute", {
    p_dispute_id: disputeId,
    p_admin_id: adminId,
    p_expected_updated_at: version,
    p_action: "resolve",
    p_resolution: "The provider completed the agreed rework.",
  });
  expect(revalidatePath).toHaveBeenCalledWith("/admin/disputes");
  expect(revalidatePath).toHaveBeenCalledWith(
    "/dashboard/bookings/[id]/dispute",
    "page",
  );
  expect(revalidatePath).toHaveBeenCalledWith(
    "/dashboard/provider/jobs/[id]",
    "page",
  );
});

test("asks the reviewer to reload when another admin made the decision first", async () => {
  rpc.mockResolvedValue({ data: false, error: null });
  expect((await save("close", "The case was already assessed.")).status).toBe(
    "stale",
  );
  expect(revalidatePath).not.toHaveBeenCalled();
});

function refund(
  action: string,
  amount: string,
  reason = "  Please review the confirmed payment.  ",
) {
  const form = new FormData();
  form.set("refundAction", action);
  form.set("refundAmount", amount);
  form.set("refundReason", reason);
  return saveRefundReview(
    disputeId,
    version,
    { status: "idle", message: "" },
    form,
  );
}

test("refers a proposed amount in KES through the authenticated review RPC", async () => {
  rpc.mockResolvedValue({ data: "referred", error: null });
  expect((await refund("refer", "1250.50")).status).toBe("saved");
  expect(rpc).toHaveBeenCalledWith("record_dispute_refund_review", {
    p_dispute_id: disputeId,
    p_admin_id: adminId,
    p_expected_updated_at: version,
    p_action: "refer",
    p_amount: 1250.5,
    p_reason: "Please review the confirmed payment.",
  });
  expect(revalidatePath).toHaveBeenCalledWith(
    "/dashboard/bookings/[id]/dispute",
    "page",
  );
});

test("refuses a malformed amount or unknown action before using a privileged client", async () => {
  expect((await refund("refer", "1e4")).status).toBe("error");
  expect((await refund("refer", "22.001")).status).toBe("error");
  expect((await refund("refer", "-1")).status).toBe("error");
  expect((await refund("process", "44")).status).toBe("error");
  expect((await refund("decline", "", " ")).status).toBe("error");
  expect(createAdminClient).not.toHaveBeenCalled();
});

test("a decline ignores amount input and explains conflicts and payment blocks", async () => {
  rpc.mockResolvedValueOnce({ data: "declined", error: null });
  expect((await refund("decline", "10000")).status).toBe("saved");
  expect(rpc).toHaveBeenLastCalledWith(
    "record_dispute_refund_review",
    expect.objectContaining({
      p_action: "decline",
      p_amount: null,
    }),
  );
  rpc.mockResolvedValueOnce({ data: "conflict", error: null });
  expect((await refund("refer", "500")).status).toBe("stale");
  rpc.mockResolvedValueOnce({ data: "payment_review_required", error: null });
  expect(await refund("refer", "500")).toMatchObject({
    status: "error",
    message: expect.stringContaining("confirmed M-Pesa"),
  });
});
