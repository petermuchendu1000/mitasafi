/** @jest-environment node */

import { createAdminClient } from "@/lib/supabase/admin";
import { readLeaseConversation } from "./lease-messages";

jest.mock("server-only", () => ({}), { virtual: true });
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));

const rpc = jest.fn();
const abortSignal = jest.fn();
const actor = "d527a09f-50b8-4481-886f-396b202de2b6";
const lease = "143cebb0-7abe-4ba7-8bc1-188453e6a4ca";
const id = "e22b329f-c6e3-4dcc-96de-f114ad30ec01";
const sentAt = "2026-12-13T13:00:00.123456+00:00";
const data = {
  outcome: "ok",
  participant: "resident",
  building_name: "Kilimani Heights",
  unit_label: "A1",
  can_send: false,
  has_messages: true,
  messages: [{ id, body: "Can I collect a second parking pass?", sender: "resident", sent_at: sentAt, recipient_id: "private" }],
  next_message_id: id,
};

beforeEach(() => {
  jest.clearAllMocks();
  rpc.mockReturnValue({ abortSignal });
  jest.mocked(createAdminClient).mockReturnValue({ rpc } as never);
});

test("maps the current lease page and keeps private fields out of the result", async () => {
  abortSignal.mockResolvedValueOnce({ data });

  await expect(readLeaseConversation(actor, lease, { before: id.toUpperCase() })).resolves.toEqual({
    outcome: "ok", participant: "resident", buildingName: "Kilimani Heights", unitLabel: "A1",
    canSend: false, hasMessages: true,
    messages: [{ id, body: data.messages[0].body, sender: "resident", sentAt }], nextMessageId: id,
  });
  expect(rpc).toHaveBeenCalledWith("read_lease_conversation", { p_actor: actor, p_lease_id: lease, p_before_id: id });
});

test("uses the summary-only RPC mode for My Home and discards any returned body", async () => {
  abortSignal.mockResolvedValueOnce({ data });

  await expect(readLeaseConversation(actor, lease, { before: id, summaryOnly: true })).resolves.toMatchObject({
    hasMessages: true, messages: [], nextMessageId: null,
  });
  expect(rpc).toHaveBeenCalledWith("read_lease_conversation", { p_actor: actor, p_lease_id: lease, p_summary_only: true });
});

test("fails closed for an unavailable lease or an invalid continuation", async () => {
  abortSignal.mockResolvedValueOnce({ data: { ...data, outcome: "not_available" } });
  abortSignal.mockResolvedValueOnce({ data: { ...data, next_message_id: "invalid" } });

  await expect(readLeaseConversation(actor, lease)).resolves.toEqual({ outcome: "not_available" });
  await expect(readLeaseConversation(actor, lease)).resolves.toEqual({ outcome: "error" });
});
