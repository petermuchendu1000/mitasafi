import { StrictMode } from "react";
import { act, fireEvent, render } from "@testing-library/react";
import { usePathname } from "next/navigation";
import { journeyPreferenceChangedEvent } from "./journey";
import { trackJourneyOutbound } from "./journey-browser";
import { JourneyTracker } from "./use-journey";

jest.mock("next/navigation", () => ({ usePathname: jest.fn() }));

const fetchJourney = jest.fn();
const originalFetch = globalThis.fetch;
const route = jest.mocked(usePathname);

function calls() {
  return fetchJourney.mock.calls.map(([url, request]) => {
    expect(url).toBe("/api/analytics/journey");
    expect(request).toMatchObject({
      credentials: "omit",
      referrerPolicy: "no-referrer",
      headers: {
        "X-MitaSafi-Journey": "on",
        "Content-Type": "application/json",
      },
      keepalive: true,
    });
    return JSON.parse(request.body);
  });
}

function move(pathname: string, query = "") {
  route.mockReturnValue(pathname);
  window.history.replaceState(null, "", pathname + query);
}

function choose(value = "on") {
  document.cookie = `mitasafi_journey=${value}; Path=/`;
  act(() => window.dispatchEvent(new Event(journeyPreferenceChangedEvent)));
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.spyOn(document, "hasFocus").mockReturnValue(true);
  jest.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  jest.spyOn(document, "referrer", "get").mockReturnValue("");
  fetchJourney.mockReset().mockResolvedValue({ ok: true });
  globalThis.fetch = fetchJourney;
  move("/");
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  document.cookie = "mitasafi_journey=; Max-Age=0; Path=/";
  document.cookie = "mitasafi_analytics=; Max-Age=0; Path=/";
  jest.restoreAllMocks();
  jest.useRealTimers();
});

test("scripted sharing records only the outbound category on eligible pages", () => {
  move("/properties");
  trackJourneyOutbound("social");
  expect(calls()).toEqual([]);

  choose();
  trackJourneyOutbound("social");
  move("/dashboard/profile");
  trackJourneyOutbound("social");
  expect(calls()).toEqual([
    { surface: "rentals", kind: "outbound", bucket: "social", value: 1 },
  ]);
});

test("requires opt-in, honors baseline opt-out, and drops unsent time and movement", () => {
  const screen = render(<JourneyTracker />);
  act(() => jest.advanceTimersByTime(30_000));
  expect(fetchJourney).not.toHaveBeenCalled();

  choose();
  expect(calls()).toEqual([
    { surface: "home", kind: "page", bucket: "browser", value: 1 },
  ]);
  act(() => jest.advanceTimersByTime(4000));
  choose("off");
  move("/services");
  screen.rerender(<JourneyTracker />);
  act(() => jest.advanceTimersByTime(30_000));
  expect(calls()).toHaveLength(1);

  document.cookie = "mitasafi_analytics=off; Path=/";
  choose();
  expect(calls()).toHaveLength(1);
  document.cookie = "mitasafi_analytics=; Max-Age=0; Path=/";
  choose();
  expect(calls()[1]).toEqual({
    surface: "services",
    kind: "page",
    bucket: "browser",
    value: 1,
  });
  expect(calls()).toHaveLength(2);
});

test.each(["gpc", "dnt"])(
  "browser %s overrides the advanced preference",
  (signal) => {
    const property = signal === "gpc" ? "globalPrivacyControl" : "doNotTrack";
    const previous = Object.getOwnPropertyDescriptor(navigator, property);
    Object.defineProperty(navigator, property, {
      configurable: true,
      value: signal === "gpc" ? true : "1",
    });
    try {
      choose();
      render(<JourneyTracker />);
      expect(fetchJourney).not.toHaveBeenCalled();
    } finally {
      if (previous) Object.defineProperty(navigator, property, previous);
      else Reflect.deleteProperty(navigator, property);
    }
  },
);

test("reports fixed page groups and arrival categories, without identifying adjacent routes", () => {
  choose();
  jest
    .spyOn(document, "referrer", "get")
    .mockReturnValue("https://wall.example/reset/0123?email=name@example.test");
  move(
    "/find/juja/cheap-bedsitter",
    "?utm_medium=paid_social&utm_campaign=private-campaign",
  );
  const screen = render(
    <StrictMode>
      <JourneyTracker />
    </StrictMode>,
  );
  expect(calls()).toEqual([
    { surface: "local_search", kind: "page", bucket: "browser", value: 1 },
    { surface: "local_search", kind: "entry", bucket: "paid_social", value: 1 },
  ]);
  move("/properties/acct-123");
  screen.rerender(
    <StrictMode>
      <JourneyTracker />
    </StrictMode>,
  );
  expect(calls().slice(2)).toEqual([
    { surface: "rental_detail", kind: "page", bucket: "browser", value: 1 },
    {
      surface: "rental_detail",
      kind: "transition",
      bucket: "local_search",
      value: 1,
    },
  ]);
  move("/dashboard/provider/messages");
  screen.rerender(
    <StrictMode>
      <JourneyTracker />
    </StrictMode>,
  );
  move("/login");
  screen.rerender(
    <StrictMode>
      <JourneyTracker />
    </StrictMode>,
  );
  expect(calls().slice(4)).toEqual([
    { surface: "sign_in", kind: "page", bucket: "browser", value: 1 },
  ]);
});

test("recognizes an approved same-site document hop", () => {
  choose();
  move("/properties/details-123");
  jest
    .spyOn(document, "referrer", "get")
    .mockReturnValue(`${location.origin}/properties?where=private`);
  render(<JourneyTracker />);
  expect(calls().at(-1)).toEqual({
    surface: "rental_detail",
    kind: "transition",
    bucket: "rentals",
    value: 1,
  });
});

test("counts visible foreground time with an idle cap and resumes after the user returns", () => {
  choose();
  render(<JourneyTracker />);
  const seconds = () =>
    calls().flatMap((call) => (call.kind === "active" ? [call.value] : []));
  act(() => jest.advanceTimersByTime(65_000));
  expect(seconds()).toEqual([15, 15]);
  fireEvent.pointerDown(document.body);
  act(() => jest.advanceTimersByTime(3500));
  fireEvent(window, new Event("blur"));
  expect(seconds()).toEqual([15, 15, 3]);
  act(() => jest.advanceTimersByTime(30_000));
  expect(seconds()).toEqual([15, 15, 3]);
  fireEvent(window, new Event("focus"));
  act(() => jest.advanceTimersByTime(2500));
  jest.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  fireEvent(document, new Event("visibilitychange"));
  act(() => jest.advanceTimersByTime(30_000));
  expect(seconds()).toEqual([15, 15, 3, 3]);

  jest.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  fireEvent(window, new Event("pageshow"));
  act(() => jest.advanceTimersByTime(2400));
  fireEvent(window, new Event("pagehide"));
  fireEvent(document, new Event("visibilitychange"));
  act(() => jest.advanceTimersByTime(30_000));
  expect(seconds()).toEqual([15, 15, 3, 3, 2]);
  expect(calls().filter((call) => call.kind === "page")).toHaveLength(1);
});

test("counts each reached scroll milestone once and no scroll coordinates", () => {
  choose();
  render(<JourneyTracker />);
  const target = document.scrollingElement ?? document.documentElement;
  const original = Object.getOwnPropertyDescriptors(target);
  try {
    Object.defineProperties(target, {
      clientHeight: { configurable: true, value: 200 },
      scrollHeight: { configurable: true, value: 1000 },
      scrollTop: { configurable: true, writable: true, value: 0 },
    });
    fireEvent.scroll(document);
    target.scrollTop = 350;
    fireEvent.scroll(document);
    target.scrollTop = 720;
    fireEvent.scroll(document);
    fireEvent.scroll(document);
    expect(calls().filter((call) => call.kind === "scroll")).toEqual(
      ["25", "50", "75", "90"].map((bucket) => ({
        surface: "home",
        kind: "scroll",
        bucket,
        value: 1,
      })),
    );
  } finally {
    for (const key of ["clientHeight", "scrollHeight", "scrollTop"]) {
      if (original[key]) Object.defineProperty(target, key, original[key]);
      else Reflect.deleteProperty(target, key);
    }
  }
});

test("records outbound link categories and uses standalone web mode when available", () => {
  choose();
  Object.defineProperty(navigator, "standalone", {
    value: true,
    configurable: true,
  });
  try {
    const { getByText } = render(
      <>
        <JourneyTracker />
        <a href="https://www.google.co.ke/maps/dir/?destination=private-coordinates">
          Maps
        </a>
        <a href="https://wa.me/contact-id?text=private">Social</a>
        <a href="mailto:personal@example.test">Email</a>
        <a href="tel:+12025550123">Call</a>
        <a href="https://example.test/secret">Other</a>
        <a href={`${location.origin}/properties/private-id`}>Internal</a>
        <a
          href="https://example.test/intercepted"
          onClick={(event) => event.preventDefault()}
        >
          Intercepted
        </a>
      </>,
    );
    for (const name of [
      "Maps",
      "Social",
      "Email",
      "Call",
      "Other",
      "Internal",
      "Intercepted",
    ])
      fireEvent.click(getByText(name));
    document.dispatchEvent(new Event("visibilitychange"));
    expect(calls()[0]).toEqual({
      surface: "home",
      kind: "page",
      bucket: "installed_web",
      value: 1,
    });
    expect(calls().filter((call) => call.kind === "outbound")).toEqual(
      ["maps", "social", "email", "call", "other"].map((bucket) => ({
        surface: "home",
        kind: "outbound",
        bucket,
        value: 1,
      })),
    );
  } finally {
    Reflect.deleteProperty(navigator, "standalone");
  }
});
