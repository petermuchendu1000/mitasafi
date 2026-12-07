import { StrictMode } from "react";
import { act, fireEvent, render } from "@testing-library/react";
import { usePathname, useSearchParams } from "next/navigation";
import { onCLS, onINP, onLCP } from "web-vitals";
import { journeyPreferenceChangedEvent } from "./journey";
import { ExperienceTracker } from "./use-experience";

jest.mock("next/navigation", () => ({
  usePathname: jest.fn(),
  useSearchParams: jest.fn(),
}));
jest.mock("web-vitals", () => ({
  onLCP: jest.fn(),
  onINP: jest.fn(),
  onCLS: jest.fn(),
}));

const fetchExperience = jest.fn();
const originalFetch = globalThis.fetch;
const originalObserver = Object.getOwnPropertyDescriptor(
  globalThis,
  "PerformanceObserver",
);
const lcp = {
  name: "LCP",
  rating: "good",
  value: 1234,
  delta: 1234,
  id: "not-collected",
  entries: [],
  navigationType: "navigate",
  navigationId: 1001,
  navigationURL: "https://external.example/secret?exact=value",
} as const;

function calls() {
  return fetchExperience.mock.calls.map(([url, request]) => {
    expect(url).toBe("/api/analytics/experience");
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

function move(path: string, query = "") {
  window.history.replaceState(null, "", path + query);
  jest.mocked(usePathname).mockReturnValue(path);
  jest
    .mocked(useSearchParams)
    .mockReturnValue(
      new URLSearchParams(query) as ReturnType<typeof useSearchParams>,
    );
}

function choose(value: boolean) {
  document.cookie = `mitasafi_journey=${value ? "on" : "off"}; Path=/`;
  fireEvent(window, new Event(journeyPreferenceChangedEvent));
}

function scriptError() {
  fireEvent(
    window,
    new ErrorEvent("error", {
      message: "private error message",
      filename: "/private/file.js",
      error: new Error("private error stack"),
    }),
  );
}

function rejection() {
  const event = new Event("unhandledrejection");
  Object.defineProperty(event, "reason", {
    get() {
      throw new Error("private reason was read");
    },
  });
  fireEvent(window, event);
}

beforeEach(() => {
  jest.clearAllMocks();
  Object.defineProperty(globalThis, "PerformanceObserver", {
    value: jest.fn(),
    configurable: true,
  });
  fetchExperience.mockResolvedValue({ ok: true });
  globalThis.fetch = fetchExperience;
  move("/properties", "?q=private+term");
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  document.cookie = "mitasafi_journey=; Max-Age=0; Path=/";
  document.cookie = "mitasafi_analytics=; Max-Age=0; Path=/";
  if (originalObserver)
    Object.defineProperty(globalThis, "PerformanceObserver", originalObserver);
  else Reflect.deleteProperty(globalThis, "PerformanceObserver");
});

test("loads primary metrics only with prior opt-in and reports each rating once", async () => {
  choose(true);
  render(
    <StrictMode>
      <ExperienceTracker />
    </StrictMode>,
  );
  await act(async () => {});
  expect(onLCP).toHaveBeenCalledTimes(1);
  expect(onINP).toHaveBeenCalledTimes(1);
  expect(onCLS).toHaveBeenCalledTimes(1);

  const recordLcp = jest.mocked(onLCP).mock.calls[0][0];
  const recordInp = jest.mocked(onINP).mock.calls[0][0];
  const recordCls = jest.mocked(onCLS).mock.calls[0][0];
  recordLcp({ ...lcp, entries: [] });
  recordLcp({ ...lcp, entries: [], rating: "poor" });
  recordInp({ ...lcp, entries: [], name: "INP", rating: "needs-improvement" });
  recordCls({ ...lcp, entries: [], name: "CLS", rating: "poor" });
  expect(calls()).toEqual([
    { surface: "rentals", metric: "lcp", bucket: "good" },
    { surface: "rentals", metric: "inp", bucket: "needs_improvement" },
    { surface: "rentals", metric: "cls", bucket: "poor" },
  ]);
});

test("default-off prevents data and late opt-in affects only newly observed runtime errors", async () => {
  render(<ExperienceTracker />);
  scriptError();
  rejection();
  expect(fetchExperience).not.toHaveBeenCalled();
  choose(true);
  await act(async () => {});
  expect(onLCP).not.toHaveBeenCalled();
  expect(onINP).not.toHaveBeenCalled();
  expect(onCLS).not.toHaveBeenCalled();
  expect(fetchExperience).not.toHaveBeenCalled();
  scriptError();
  expect(calls()).toEqual([
    { surface: "rentals", metric: "script_error", bucket: "observed" },
  ]);
});

test("errors are coarse, limited per group, and exclude resource failures and private routes", async () => {
  choose(true);
  const screen = render(<ExperienceTracker />);
  await act(async () => {});
  fireEvent(window, new Event("error"));
  scriptError();
  scriptError();
  rejection();
  rejection();
  move("/dashboard/provider/messages");
  screen.rerender(<ExperienceTracker />);
  scriptError();
  rejection();
  move("/services/provider/private-id");
  screen.rerender(<ExperienceTracker />);
  scriptError();
  rejection();
  expect(calls()).toEqual([
    { surface: "rentals", metric: "script_error", bucket: "observed" },
    { surface: "rentals", metric: "promise_rejection", bucket: "observed" },
    { surface: "provider_detail", metric: "script_error", bucket: "observed" },
    {
      surface: "provider_detail",
      metric: "promise_rejection",
      bucket: "observed",
    },
  ]);
});

test("bfcache, soft-navigation samples and later changes to the query are outside initial page ratings", async () => {
  choose(true);
  const screen = render(<ExperienceTracker />);
  await act(async () => {});
  const record = jest.mocked(onLCP).mock.calls[0][0];
  record({ ...lcp, entries: [], navigationType: "back-forward-cache" });
  record({ ...lcp, entries: [], navigationType: "soft-navigation" });
  move("/properties", "?q=a+new+term");
  screen.rerender(<ExperienceTracker />);
  move("/properties", "?q=private+term");
  screen.rerender(<ExperienceTracker />);
  record({ ...lcp, entries: [] });
  expect(fetchExperience).not.toHaveBeenCalled();
});

test("revocation invalidates buffered ratings even after opting in again", async () => {
  choose(true);
  render(<ExperienceTracker />);
  await act(async () => {});
  const record = jest.mocked(onLCP).mock.calls[0][0];
  choose(false);
  record({ ...lcp, entries: [] });
  rejection();
  choose(true);
  record({ ...lcp, entries: [] });
  expect(fetchExperience).not.toHaveBeenCalled();
});

test("does not apply hard-navigation timing to a later page when hydration is delayed", async () => {
  choose(true);
  const previous = Object.getOwnPropertyDescriptor(
    performance,
    "getEntriesByType",
  );
  Object.defineProperty(performance, "getEntriesByType", {
    configurable: true,
    value: () => [{ name: `${location.origin}/services` }],
  });
  try {
    render(<ExperienceTracker />);
    await act(async () => {});
    expect(onLCP).not.toHaveBeenCalled();
    expect(fetchExperience).not.toHaveBeenCalled();
  } finally {
    if (previous)
      Object.defineProperty(performance, "getEntriesByType", previous);
    else Reflect.deleteProperty(performance, "getEntriesByType");
  }
});

test.each(["globalPrivacyControl", "doNotTrack"] as const)(
  "respects %s",
  async (property) => {
    choose(true);
    const previous = Object.getOwnPropertyDescriptor(navigator, property);
    Object.defineProperty(navigator, property, {
      configurable: true,
      value: property === "doNotTrack" ? "1" : true,
    });
    try {
      render(<ExperienceTracker />);
      await act(async () => {});
      scriptError();
      expect(onLCP).not.toHaveBeenCalled();
      expect(fetchExperience).not.toHaveBeenCalled();
    } finally {
      if (previous) Object.defineProperty(navigator, property, previous);
      else Reflect.deleteProperty(navigator, property);
    }
  },
);
