/** @jest-environment node */

import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { confirmRefundRecipient } from "./actions";

jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));
jest.mock("@/lib/supabase/server", () => ({ createClient: jest.fn() }));

const actor = "09104b46-2743-44e9-b2da-053058723ba6";
const statement = "1ddbeb78-0b76-4b24-8050-d1eed095fbb3";
const token = "7".repeat(64);
const rpc = jest.fn();
const respond = jest.fn();

beforeEach(() => {
  jest.resetAllMocks();
  jest
    .mocked(createClient)
    .mockResolvedValue({
      auth: {
        getUser: async () => ({ data: { user: { id: actor } }, error: null }),
      },
    } as unknown as Awaited<ReturnType<typeof createClient>>);
  jest
    .mocked(createAdminClient)
    .mockReturnValue({ rpc } as unknown as ReturnType<
      typeof createAdminClient
    >);
  rpc.mockReturnValue({ abortSignal: respond });
});

test("uses the authenticated renter and exact statement and ignores client-injected account data", async () => {
  const form = new FormData();
  form.set("p_actor_id", "someone else");
  form.set("phone", "0700000000");
  respond.mockResolvedValue({ data: { outcome: "confirmed" }, error: null });
  expect(await confirmRefundRecipient(statement, token, {}, form)).toEqual({
    message: "Your refund number is confirmed.",
  });
  expect(rpc).toHaveBeenCalledTimes(1);
  expect(rpc).toHaveBeenCalledWith("confirm_lease_deposit_refund_recipient", {
    p_actor_id: actor,
    p_statement_id: statement,
    p_recipient_token: token,
  });
  expect(revalidatePath).toHaveBeenCalledWith(
    "/dashboard/rent/deposits/refunds",
  );
  expect(revalidatePath).toHaveBeenCalledWith(
    "/dashboard/landlord/rent/deposits/refunds",
  );
});

test("rejects malformed and stale tokens and avoids revalidation of failed writes", async () => {
  expect(
    await confirmRefundRecipient(statement, "invalid", {}, new FormData()),
  ).toHaveProperty("refresh", true);
  expect(rpc).not.toHaveBeenCalled();
  respond.mockResolvedValue({ data: { outcome: "changed" }, error: null });
  expect(
    await confirmRefundRecipient(statement, token, {}, new FormData()),
  ).toHaveProperty("refresh", true);
  expect(revalidatePath).not.toHaveBeenCalled();
});
