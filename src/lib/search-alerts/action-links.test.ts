/** @jest-environment node */
import {
  parseSearchAlertAction,
  searchAlertActionUrl,
  verifySearchAlertAction,
} from "./action-links";

const id = "10000000-0000-4000-a000-000000000001";
const email = "renter@example.invalid";
const now = Date.parse("2026-12-11T06:00:00Z");
const previous = process.env.SEARCH_ALERT_LINK_SECRET;
const keyOf = (href: string | null) => new URL(href!).searchParams.get("key")!;

beforeEach(() => {
  process.env.SEARCH_ALERT_LINK_SECRET =
    "isolated-long-enough-signing-material";
});
afterAll(() => {
  if (previous === undefined) delete process.env.SEARCH_ALERT_LINK_SECRET;
  else process.env.SEARCH_ALERT_LINK_SECRET = previous;
});

test("confirmation is stable for provider retries that day and expires", () => {
  const link = searchAlertActionUrl(id, "confirm-email", email, now);
  expect(link).toEqual(
    searchAlertActionUrl(id, "confirm-email", email, now + 30_000),
  );
  expect(link).not.toContain(email);
  const key = keyOf(link);
  expect(verifySearchAlertAction(key, email, now)).toEqual({
    id,
    action: "confirm-email",
  });
  expect(
    verifySearchAlertAction(key, "someone@example.invalid", now),
  ).toBeNull();
  expect(
    verifySearchAlertAction(key, email, now + 48 * 60 * 60 * 1000),
  ).toBeNull();
});

test("email and SMS unsubscribe keys are separate and cannot be altered", () => {
  const key = keyOf(searchAlertActionUrl(id, "unsubscribe-sms"));
  expect(verifySearchAlertAction(key)).toEqual({
    id,
    action: "unsubscribe-sms",
  });
  expect(verifySearchAlertAction(key.replace(".s.", ".e."))).toBeNull();
  expect(
    verifySearchAlertAction(key.replace("10000000", "20000000")),
  ).toBeNull();
  expect(parseSearchAlertAction([key, key])).toBeNull();
});
