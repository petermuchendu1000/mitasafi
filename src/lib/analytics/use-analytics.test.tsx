import { StrictMode } from "react";
import { fireEvent, render } from "@testing-library/react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import {
  PageViewTracker,
  SearchResultSignal,
  trackMarketplaceSignal,
} from "./use-analytics";

jest.mock("next/navigation", () => ({
  usePathname: jest.fn(),
  useSearchParams: jest.fn(),
}));

const fetchSignal = jest.fn();
const previousFetch = globalThis.fetch;

beforeEach(() => {
  fetchSignal.mockReset().mockResolvedValue({ ok: true });
  globalThis.fetch = fetchSignal;
  jest.mocked(usePathname).mockReturnValue("/services/browse");
  jest
    .mocked(useSearchParams)
    .mockReturnValue(
      new URLSearchParams("q=Private+query") as ReturnType<
        typeof useSearchParams
      >,
    );
});

afterEach(() => {
  globalThis.fetch = previousFetch;
  document.cookie = "mitasafi_analytics=; Max-Age=0; Path=/";
  window.history.replaceState(null, "", "/");
});

test("emits a single aggregate per rendered search without using session state", () => {
  render(
    <StrictMode>
      <SearchResultSignal surface="rentals" found={false} />
    </StrictMode>,
  );
  expect(fetchSignal).toHaveBeenCalledTimes(1);
  expect(fetchSignal).toHaveBeenCalledWith(
    "/api/analytics/signals",
    expect.objectContaining({
      credentials: "omit",
      referrerPolicy: "no-referrer",
      keepalive: true,
      body: JSON.stringify({ surface: "rentals", event: "search_empty" }),
    }),
  );
});

test("uses coarse surfaces for internal navigation and ignores nested card buttons", () => {
  window.history.replaceState(null, "", "/services/browse?q=private");
  const { getByText } = render(
    <>
      <PageViewTracker />
      <Link
        href="/services/provider/private-listing-id?context=private"
        onClick={(event) => event.preventDefault()}
      >
        <span>Open provider</span>
        <button type="button">Save provider</button>
      </Link>
    </>,
  );
  expect(fetchSignal).toHaveBeenCalledTimes(1);
  expect(fetchSignal.mock.calls[0][1].body).toBe(
    '{"surface":"service_browse","event":"page_view"}',
  );
  fireEvent.click(getByText("Save provider"));
  expect(fetchSignal).toHaveBeenCalledTimes(1);
  fireEvent.click(getByText("Open provider"));
  expect(fetchSignal).toHaveBeenCalledTimes(2);
  expect(fetchSignal.mock.calls[1][1].body).toBe(
    '{"surface":"service_browse","event":"provider_open"}',
  );
});

test("never measures private pages and reads browser opt-out on each action", () => {
  jest.mocked(usePathname).mockReturnValue("/dashboard/account-data");
  render(<PageViewTracker />);
  expect(fetchSignal).not.toHaveBeenCalled();

  document.cookie = "mitasafi_analytics=off; Path=/";
  trackMarketplaceSignal("home", "page_view");
  expect(fetchSignal).not.toHaveBeenCalled();
  document.cookie = "mitasafi_analytics=; Max-Age=0; Path=/";
  trackMarketplaceSignal("home", "page_view");
  expect(fetchSignal).toHaveBeenCalledTimes(1);
});
