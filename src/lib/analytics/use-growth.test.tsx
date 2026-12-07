import { StrictMode } from "react";
import { render } from "@testing-library/react";
import {
  growthCampaign,
  growthCookieName,
  growthRecentCookieName,
  growthSeenCookieName,
  marketplaceGrowthEndpoint,
} from "./growth";
import { GrowthTracker, trackGrowth } from "./use-growth";

jest.mock("next/navigation", () => ({}));

const fetchMock = jest.fn();
const fetchBeforeTests = globalThis.fetch;
const names = [
  growthCookieName,
  growthRecentCookieName,
  growthSeenCookieName,
  "mitasafi_analytics",
  "mitasafi_journey",
];

function setCookie(name: string, value: string) {
  document.cookie = `${name}=${value}; Path=/`;
}

function currentCalls() {
  return fetchMock.mock.calls.map(([url, request]) => {
    expect(url).toBe(marketplaceGrowthEndpoint);
    expect(request).toMatchObject({
      credentials: "omit",
      referrerPolicy: "no-referrer",
      keepalive: true,
      headers: {
        "Content-Type": "application/json",
        "X-MitaSafi-Growth": "on",
      },
    });
    return JSON.parse(request.body);
  });
}

beforeEach(() => {
  fetchMock.mockReset().mockResolvedValue({ ok: true });
  globalThis.fetch = fetchMock;
  jest.spyOn(document, "referrer", "get").mockReturnValue("");
  history.replaceState(null, "", "/");
});

afterEach(() => {
  globalThis.fetch = fetchBeforeTests;
  for (const name of names) document.cookie = `${name}=; Max-Age=0; Path=/`;
  jest.restoreAllMocks();
});

test("existing journey permission leaves the separate growth collector off", () => {
  setCookie("mitasafi_journey", "on");
  render(<GrowthTracker />);
  trackGrowth("onboarding", "signup_view");
  expect(currentCalls()).toEqual([]);
  expect(document.cookie).not.toContain(growthSeenCookieName);
});

test("an approved tagged arrival records its category and fixed markers once", () => {
  setCookie(growthCookieName, "on");
  history.replaceState(
    null,
    "",
    "/properties?utm_campaign=rentals_launch&private_search=fixture",
  );
  render(
    <StrictMode>
      <GrowthTracker />
    </StrictMode>,
  );
  expect(currentCalls()).toEqual([
    { kind: "campaign", bucket: "rentals_launch" },
    { kind: "entry", bucket: "first_observed" },
  ]);
  expect(document.cookie).toContain(`${growthSeenCookieName}=1`);
  expect(document.cookie).toContain(`${growthRecentCookieName}=1`);
});

test("uses a prior browser marker, honors the cooldown, and collapses unknown tags", () => {
  setCookie(growthCookieName, "on");
  setCookie(growthSeenCookieName, "1");
  const first = render(<GrowthTracker />);
  expect(currentCalls()).toEqual([
    { kind: "entry", bucket: "returning_browser" },
  ]);
  first.unmount();
  history.replaceState(
    null,
    "",
    "/services?utm_campaign=private-untagged-text",
  );
  render(<GrowthTracker />);
  expect(currentCalls()).toEqual([
    { kind: "entry", bucket: "returning_browser" },
    { kind: "campaign", bucket: "other_tagged" },
  ]);
  expect(
    growthCampaign("?utm_campaign=rentals_launch&utm_campaign=services_launch"),
  ).toBeNull();
});

test.each([
  ["/dashboard/profile", ""],
  ["/services?utm_campaign=rentals_launch", `${location.origin}/properties`],
])("skips a non-public or same-site document arrival", (path, referrer) => {
  setCookie(growthCookieName, "on");
  jest
    .mocked(Object.getOwnPropertyDescriptor(document, "referrer")?.get)
    ?.mockReturnValue(referrer);
  history.replaceState(null, "", path);
  render(<GrowthTracker />);
  expect(currentCalls()).toEqual([]);
});

test("checks current preferences again before an onboarding event", () => {
  setCookie(growthCookieName, "on");
  trackGrowth("onboarding", "signin_submit");
  setCookie("mitasafi_analytics", "off");
  trackGrowth("onboarding", "signin_success");
  expect(currentCalls()).toEqual([
    { kind: "onboarding", bucket: "signin_submit" },
  ]);
});
