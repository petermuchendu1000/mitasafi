/** @jest-environment node */

import { revalidatePath } from "next/cache";
import { getCachedRoles, getCachedUser } from "@/lib/cache/queries";
import { createAdminClient } from "@/lib/supabase/admin";
import { authorizeDepositRefund, cancelDepositRefund } from "./actions";

jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/cache/queries", () => ({
  getCachedRoles: jest.fn(),
  getCachedUser: jest.fn(),
}));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));

const landlord = "4b9a144e-67ae-4b92-8a86-fb567aac7309";
const statement = "50d3c35b-c024-465a-92e4-4d7fb1506dc0";
const authorization = "ee8f4015-ae2f-411c-ad92-689e0a4bc904";
const token = "b".repeat(64);
const result = jest.fn();
const rpc = jest.fn();

function form() {
  const form = new FormData();
  form.set("authorizationToken", token);
  form.set("p_actor_id", "actor supplied by browser");
  form.set("amount", "1");
  return form;
}

beforeEach(() => {
  jest.resetAllMocks();
  jest
    .mocked(getCachedUser)
    .mockResolvedValue({ user: { id: landlord }, error: null } as Awaited<
      ReturnType<typeof getCachedUser>
    >);
  jest
    .mocked(getCachedRoles)
    .mockResolvedValue({
      roles: [{ role: "landlord", isVerified: true }],
      error: null,
    });
  jest
    .mocked(createAdminClient)
    .mockReturnValue({ rpc } as unknown as ReturnType<
      typeof createAdminClient
    >);
  rpc.mockReturnValue({ abortSignal: result });
});

test("uses the signed-in owner and proof from the review, ignoring submitted identity or amount", async () => {
  result.mockResolvedValueOnce({
    error: null,
    data: { outcome: "duplicate", id: authorization },
  });
  expect(await authorizeDepositRefund(statement, {}, form())).toEqual({
    message: "Refund authorization saved.",
  });
  expect(rpc).toHaveBeenCalledWith("authorize_lease_deposit_refund", {
    p_actor_id: landlord,
    p_statement_id: statement,
    p_authorization_token: token,
  });
  expect(revalidatePath).toHaveBeenCalledWith(
    "/dashboard/rent/deposits/refunds",
  );
});

test("offers a refresh when facts changed and denies repeated form keys", async () => {
  const duplicate = form();
  duplicate.append("authorizationToken", token);
  expect(await authorizeDepositRefund(statement, {}, duplicate)).toHaveProperty(
    "error",
  );
  expect(rpc).not.toHaveBeenCalled();
  result.mockResolvedValueOnce({ error: null, data: { outcome: "changed" } });
  expect(await authorizeDepositRefund(statement, {}, form())).toHaveProperty(
    "error",
    expect.stringContaining("refund details changed"),
  );
  expect(revalidatePath).toHaveBeenCalledWith(
    "/dashboard/landlord/rent/deposits/refunds",
  );
});

test("cancellation requires the signed-in owner and the saved authorization ID", async () => {
  jest
    .mocked(getCachedRoles)
    .mockResolvedValueOnce({
      roles: [{ role: "customer", isVerified: true }],
      error: null,
    });
  expect(await cancelDepositRefund(authorization, {})).toHaveProperty("error");
  expect(rpc).not.toHaveBeenCalled();
  result.mockResolvedValueOnce({
    error: null,
    data: { outcome: "cancelled", id: authorization },
  });
  expect(await cancelDepositRefund(authorization, {})).toEqual({
    message: "Refund authorization cancelled.",
  });
  expect(rpc).toHaveBeenCalledWith(
    "cancel_lease_deposit_refund_authorization",
    { p_actor_id: landlord, p_authorization_id: authorization },
  );
});
