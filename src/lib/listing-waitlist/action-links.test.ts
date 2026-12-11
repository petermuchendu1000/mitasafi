/** @jest-environment node */
import {
  listingWaitlistActionUrl,
  verifyListingWaitlistAction,
} from "./action-links";

const entry = "78000000-0000-4000-a000-000000000001";
const cycle = "78000000-0000-4000-a000-000000000002";
const started = "2026-06-01T00:00:00.000Z";
const env = process.env.LISTING_WAITLIST_LINK_SECRET;

beforeEach(() => {
  process.env.LISTING_WAITLIST_LINK_SECRET =
    "isolated-listing-waitlist-test-key";
});
afterAll(() => {
  if (env === undefined) delete process.env.LISTING_WAITLIST_LINK_SECRET;
  else process.env.LISTING_WAITLIST_LINK_SECRET = env;
});

function token(action: "confirm" | "stop") {
  const url = listingWaitlistActionUrl(entry, cycle, action, started);
  if (!url) throw new Error("No action URL");
  return new URL(url).searchParams.get("key")!;
}

it("signs a stable confirmation link for the job’s original 48-hour window", () => {
  const key = token("confirm");
  expect(token("confirm")).toBe(key);
  expect(
    verifyListingWaitlistAction(key, Date.parse("2026-06-02T23:59:59.000Z")),
  ).toEqual({
    entryId: entry,
    cycleId: cycle,
    action: "confirm",
  });
  expect(
    verifyListingWaitlistAction(key, Date.parse("2026-06-03T00:00:00.000Z")),
  ).toBeNull();
  expect(listingWaitlistActionUrl(entry, cycle, "confirm")).toBeNull();
});

it("binds the stop link to its exact entry, cycle, and action", () => {
  const key = token("stop");
  expect(verifyListingWaitlistAction(key, Date.parse("2031-01-01"))).toEqual({
    entryId: entry,
    cycleId: cycle,
    action: "stop",
  });
  expect(verifyListingWaitlistAction(key.replace(cycle, entry))).toBeNull();
  expect(verifyListingWaitlistAction(key.replace(".s.", ".c."))).toBeNull();
  expect(verifyListingWaitlistAction([key])).toBeNull();
  process.env.LISTING_WAITLIST_LINK_SECRET = "a-different-listing-waitlist-key";
  expect(verifyListingWaitlistAction(key)).toBeNull();
});
