/** @jest-environment node */

import { revalidatePath } from "next/cache";
import { getCachedUser } from "@/lib/cache/queries";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendLeaseMessage } from "./actions";

jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/cache/queries", () => ({ getCachedUser: jest.fn() }));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));

const actor = "d527a09f-50b8-4481-886f-396b202de2b6";
const lease = "143cebb0-7abe-4ba7-8bc1-188453e6a4ca";
const id = "e22b329f-c6e3-4dcc-96de-f114ad30ec01";
const input = { requestKey: "571abb83-4143-433c-8551-ad08035fe2d3", body: "  Is parking free?\r\nThank you. " };
const rpc = jest.fn();
const abortSignal = jest.fn();

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(getCachedUser).mockResolvedValue({ user: { id: actor } as never, error: null });
  rpc.mockReturnValue({ abortSignal });
  jest.mocked(createAdminClient).mockReturnValue({ rpc } as never);
});

test.each(["sent", "existing"])("uses the authenticated actor and refreshes both exact routes for %s", async (outcome) => {
  abortSignal.mockResolvedValueOnce({ data: { outcome, message_id: id } });

  await expect(sendLeaseMessage(lease, input)).resolves.toEqual({ outcome, messageId: id });
  expect(rpc).toHaveBeenCalledWith("send_lease_message", {
    p_actor: actor, p_lease_id: lease, p_request_key: input.requestKey, p_body: "Is parking free?\nThank you.",
  });
  expect(revalidatePath).toHaveBeenCalledWith(`/dashboard/rent/messages/${lease}`);
  expect(revalidatePath).toHaveBeenCalledWith(`/dashboard/landlord/leases/${lease}/messages`);
});

test("rejects invalid content and an unverified session before requesting a write", async () => {
  await expect(sendLeaseMessage(lease, { ...input, body: "a".repeat(2_001) })).resolves.toEqual({ outcome: "invalid" });
  jest.mocked(getCachedUser).mockResolvedValueOnce({ user: null, error: "Not authenticated" });

  await expect(sendLeaseMessage(lease, input)).resolves.toEqual({ outcome: "not_available" });
  expect(createAdminClient).not.toHaveBeenCalled();
});

test("passes through read-only status without exposing raw failures", async () => {
  abortSignal.mockResolvedValueOnce({ data: { outcome: "disabled" } });
  abortSignal.mockResolvedValueOnce({ error: { message: "private" } });

  await expect(sendLeaseMessage(lease, input)).resolves.toEqual({ outcome: "disabled" });
  await expect(sendLeaseMessage(lease, input)).resolves.toEqual({ outcome: "error" });
  expect(revalidatePath).not.toHaveBeenCalled();
});
