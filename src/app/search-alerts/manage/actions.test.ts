/** @jest-environment node */
import { applySearchAlertLink } from "./actions";
import { searchAlertActionUrl } from "@/lib/search-alerts/action-links";

const id = "c0010000-0000-4000-a000-000000000001";
const email = "renter@example.invalid";
const rpc = jest.fn();
const from = jest.fn();
const eq = jest.fn();
const query = {
  select: jest.fn().mockReturnThis(),
  eq,
  maybeSingle: jest.fn(),
};
const previousSecret = process.env.SEARCH_ALERT_LINK_SECRET;

jest.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ from, rpc }),
}));

function keyFor(
  action: Parameters<typeof searchAlertActionUrl>[1],
  address?: string,
) {
  return new URL(searchAlertActionUrl(id, action, address)!).searchParams.get(
    "key",
  )!;
}

beforeEach(() => {
  jest.clearAllMocks();
  process.env.SEARCH_ALERT_LINK_SECRET =
    "local-action-tests-with-a-synthetic-key";
  from.mockReturnValue(query);
  eq.mockReturnValue(query);
  query.maybeSingle.mockResolvedValue({ data: { email }, error: null });
  rpc.mockReturnValue({
    abortSignal: async () => ({ data: { status: "confirmed" }, error: null }),
  });
});
afterAll(() => {
  if (previousSecret === undefined) delete process.env.SEARCH_ALERT_LINK_SECRET;
  else process.env.SEARCH_ALERT_LINK_SECRET = previousSecret;
});

test("confirmation independently verifies the stored email and scopes the atomic write", async () => {
  await expect(
    applySearchAlertLink(keyFor("confirm-email", email), "idle"),
  ).resolves.toBe("confirmed");
  expect(eq.mock.calls).toEqual([
    ["id", id],
    ["notify_email", true],
  ]);
  expect(rpc).toHaveBeenCalledWith("apply_search_alert_action", {
    p_alert_id: id,
    p_action: "confirm-email",
    p_expected_email: email,
  });
});

test("a confirmation for an older address cannot activate the new recipient", async () => {
  await expect(
    applySearchAlertLink(
      keyFor("confirm-email", "old@example.invalid"),
      "idle",
    ),
  ).resolves.toBe("invalid");
  expect(rpc).not.toHaveBeenCalled();
});

test("SMS unsubscribe only selects that channel and never reads a contact address", async () => {
  rpc.mockReturnValue({
    abortSignal: async () => ({
      data: { status: "unsubscribed" },
      error: null,
    }),
  });
  await expect(
    applySearchAlertLink(keyFor("unsubscribe-sms"), "idle"),
  ).resolves.toBe("unsubscribed");
  expect(from).not.toHaveBeenCalled();
  expect(rpc).toHaveBeenCalledWith("apply_search_alert_action", {
    p_alert_id: id,
    p_action: "unsubscribe-sms",
  });
});

test("a forged unsubscribe cannot write to the queue", async () => {
  const token = keyFor("unsubscribe-sms").replace(".s.", ".e.");
  await expect(applySearchAlertLink(token, "idle")).resolves.toBe("invalid");
  expect(rpc).not.toHaveBeenCalled();
});
