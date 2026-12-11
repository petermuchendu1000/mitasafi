/** @jest-environment node */
import { applyListingWaitlistLink } from "./actions";
import { listingWaitlistActionUrl } from "@/lib/listing-waitlist/action-links";

const entry = "28000000-0000-4000-a000-000000000001";
const cycle = "28000000-0000-4000-a000-000000000002";
const rpc = jest.fn();
const previous = process.env.LISTING_WAITLIST_LINK_SECRET;
jest.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ rpc }),
}));

beforeEach(() => {
  jest.resetAllMocks();
  process.env.LISTING_WAITLIST_LINK_SECRET = "isolated-waitlist-link-test-key";
});
afterAll(() => {
  if (previous === undefined) delete process.env.LISTING_WAITLIST_LINK_SECRET;
  else process.env.LISTING_WAITLIST_LINK_SECRET = previous;
});

function key(action: "confirm" | "stop") {
  const url = listingWaitlistActionUrl(
    entry,
    cycle,
    action,
    new Date().toISOString(),
  );
  if (!url) throw new Error("No signed link");
  return new URL(url).searchParams.get("key")!;
}

it.each([
  ["confirm", "confirm", "confirmed"],
  ["stop", "unsubscribe", "stopped"],
] as const)(
  "only applies a signed %s for its exact cycle",
  async (kind, action, outcome) => {
    rpc.mockReturnValue({
      abortSignal: async () => ({ data: { status: outcome }, error: null }),
    });
    expect(await applyListingWaitlistLink(key(kind), "idle")).toBe(outcome);
    expect(rpc).toHaveBeenCalledWith("apply_listing_waitlist_link", {
      p_entry_id: entry,
      p_cycle_id: cycle,
      p_action: action,
    });
  },
);

it("rejects tampered links without storage access", async () => {
  expect(
    await applyListingWaitlistLink(key("stop").replace(cycle, entry), "idle"),
  ).toBe("invalid");
  expect(rpc).not.toHaveBeenCalled();
});

it("reports a stopped or superseded confirmation separately from an outage", async () => {
  rpc.mockReturnValue({
    abortSignal: async () => ({ data: { status: "unavailable" }, error: null }),
  });
  expect(await applyListingWaitlistLink(key("confirm"), "idle")).toBe(
    "invalid",
  );
  rpc.mockReturnValue({
    abortSignal: async () => ({ data: null, error: { code: "57014" } }),
  });
  expect(await applyListingWaitlistLink(key("confirm"), "idle")).toBe(
    "unavailable",
  );
});
