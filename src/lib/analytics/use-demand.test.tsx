import { StrictMode } from "react";
import { render } from "@testing-library/react";
import { useSearchParams } from "next/navigation";
import type { DemandObservation } from "./demand";
import { DemandResultSignal } from "./use-demand";

jest.mock("next/navigation", () => ({ useSearchParams: jest.fn() }));

const originalFetch = globalThis.fetch;
const fetchDemand = jest.fn();
const observation: DemandObservation = {
  market: "rentals",
  area: "juja",
  category: "bedsitter",
  budget: "any",
  outcome: "no_matches",
};

function query(value: string) {
  jest
    .mocked(useSearchParams)
    .mockReturnValue(
      new URLSearchParams(value) as ReturnType<typeof useSearchParams>,
    );
}

beforeEach(() => {
  globalThis.fetch = fetchDemand;
  fetchDemand.mockReset().mockResolvedValue({ ok: true });
  query("q=private+housing+need&location=juja");
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  document.cookie = "mitasafi_journey=; Max-Age=0; Path=/";
  document.cookie = "mitasafi_analytics=; Max-Age=0; Path=/";
});

test("sends only aggregate dimensions once and ignores sorting and unrelated parameters", () => {
  document.cookie = "mitasafi_journey=on; Path=/";
  const screen = render(
    <StrictMode>
      <DemandResultSignal observation={observation} />
    </StrictMode>,
  );
  expect(fetchDemand).toHaveBeenCalledTimes(1);
  expect(fetchDemand).toHaveBeenCalledWith(
    "/api/analytics/demand",
    expect.objectContaining({
      credentials: "omit",
      referrerPolicy: "no-referrer",
      keepalive: true,
      headers: {
        "Content-Type": "application/json",
        "X-MitaSafi-Journey": "on",
      },
      body: JSON.stringify(observation),
    }),
  );

  query("location=juja&q=private+housing+need&sort=price_low&utm_medium=email");
  screen.rerender(
    <StrictMode>
      <DemandResultSignal
        observation={{ ...observation, outcome: "matches" }}
      />
    </StrictMode>,
  );
  expect(fetchDemand).toHaveBeenCalledTimes(1);

  query("q=another+private+query&location=juja");
  screen.rerender(
    <StrictMode>
      <DemandResultSignal observation={{ ...observation }} />
    </StrictMode>,
  );
  expect(fetchDemand).toHaveBeenCalledTimes(2);
  expect(fetchDemand.mock.calls[1][1].body).toBe(JSON.stringify(observation));
});

test("requires explicit opt-in and lets base analytics opt-out take precedence", () => {
  const screen = render(<DemandResultSignal observation={observation} />);
  expect(fetchDemand).not.toHaveBeenCalled();

  document.cookie = "mitasafi_journey=on; Path=/";
  document.cookie = "mitasafi_analytics=off; Path=/";
  query("q=another+private+query&location=juja");
  screen.rerender(<DemandResultSignal observation={observation} />);
  expect(fetchDemand).not.toHaveBeenCalled();
});

test.each(["globalPrivacyControl", "doNotTrack"] as const)(
  "respects %s",
  (property) => {
    document.cookie = "mitasafi_journey=on; Path=/";
    const previous = Object.getOwnPropertyDescriptor(navigator, property);
    Object.defineProperty(navigator, property, {
      configurable: true,
      value: property === "doNotTrack" ? "1" : true,
    });
    try {
      render(<DemandResultSignal observation={observation} />);
      expect(fetchDemand).not.toHaveBeenCalled();
    } finally {
      if (previous) Object.defineProperty(navigator, property, previous);
      else Reflect.deleteProperty(navigator, property);
    }
  },
);
