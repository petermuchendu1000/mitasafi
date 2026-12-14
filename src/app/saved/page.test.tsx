/**
 * @jest-environment jsdom
 */

import { act, fireEvent, render, screen } from "@testing-library/react";
import { addNotification } from "@/lib/notifications";
import {
  addSavedListing,
  readSavedListings,
  removeSavedListing,
  writeSavedListings,
} from "@/lib/saved-listings/store";
import SavedListingsPage from "./page";

jest.mock("@/components/landing", () => ({
  Navbar: () => null,
  Footer: () => null,
}));
jest.mock("@/components/ui", () => ({
  Container: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
jest.mock("@/components/shared", () => ({
  ListingCard: ({
    listing,
  }: {
    listing: { title: string; status: string };
  }) => <article data-status={listing.status}>{listing.title}</article>,
  ListingCardSkeleton: () => null,
}));
jest.mock("@/components/listings/UnavailableListingModal", () => ({
  UnavailableListingModal: () => null,
}));
jest.mock("@/hooks/useUnreadNotificationCount", () => ({
  useUnreadNotificationCount: () => 0,
}));
jest.mock("@/hooks/useRealtimeListingStatus", () => ({
  useRealtimeListingStatus: () => ({ isConnected: false }),
}));
jest.mock("@/hooks/useSignedIn", () => ({ useSignedIn: () => true }));
jest.mock("@/lib/notifications", () => ({ addNotification: jest.fn() }));

const fetchListings = jest.fn<Promise<Response>, Parameters<typeof fetch>>();
const nativeFetch = globalThis.fetch;

beforeEach(() => {
  window.localStorage.clear();
  jest.clearAllMocks();
  fetchListings.mockReset();
  globalThis.fetch = fetchListings;
});

afterEach(() => {
  globalThis.fetch = nativeFetch;
});

function seedSaved(count: number) {
  const ids = Array.from(
    { length: count },
    (_, index) => "home-" + (index + 1),
  );
  writeSavedListings(
    ids.map((listingId) => ({
      listingId,
      savedAt: "2026-12-14T09:00:00.000Z",
      lastKnownStatus: listingId === "home-51" ? "rented" : "active",
    })),
  );
  return ids;
}

function requestedIds(input: Parameters<typeof fetch>[0]) {
  return new URL(String(input), "https://example.test").searchParams
    .get("ids")!
    .split(",");
}

function batchResponse(ids: string[], ok = true) {
  return {
    ok,
    json: async () => ({
      listings: ids.map((id) => ({
        id,
        title: "Saved " + id,
        status: id === "home-51" ? "rented" : "active",
      })),
    }),
  } as Response;
}

function cards() {
  return screen.getAllByRole("article").map((card) => card.textContent);
}

test("loads more than 50 saved homes in order and keeps availability actions", async () => {
  const ids = seedSaved(53);
  fetchListings.mockImplementation(async (input) =>
    batchResponse(requestedIds(input).reverse()),
  );
  render(<SavedListingsPage />);

  expect(await screen.findByText("Saved home-53")).toBeVisible();
  expect(screen.getByRole("status")).toHaveTextContent(
    "Live updates unavailable",
  );
  expect(
    fetchListings.mock.calls.map(([input]) => requestedIds(input).length),
  ).toEqual([50, 3]);
  expect(cards()).toEqual(ids.map((id) => "Saved " + id));
  expect(screen.getByText("Saved home-51")).toHaveAttribute(
    "data-status",
    "rented",
  );
  expect(
    screen.getByRole("button", { name: "Notify me about Saved home-51" }),
  ).toBeVisible();
  expect(addNotification).not.toHaveBeenCalled();
});

test("keeps all saved IDs when one batch fails and allows an in-page retry", async () => {
  const ids = seedSaved(51);
  fetchListings
    .mockResolvedValueOnce(batchResponse([]))
    .mockResolvedValueOnce(batchResponse([], false))
    .mockImplementation(async (input) => batchResponse(requestedIds(input)));
  render(<SavedListingsPage />);

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Couldn’t load all saved properties.",
  );
  expect(screen.getByText("51 properties")).toBeVisible();
  expect(readSavedListings().map(({ listingId }) => listingId)).toEqual(ids);
  expect(addNotification).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByText("Saved home-51")).toBeVisible();
  expect(cards()).toHaveLength(51);
  expect(screen.queryByRole("alert")).toBeNull();
});

test("ignores an older batch after saves change even if that request still resolves", async () => {
  seedSaved(51);
  let resolvePrevious: (value: Response) => void = () => {};
  const previous = new Promise<Response>((resolve) => {
    resolvePrevious = resolve;
  });
  fetchListings
    .mockReturnValueOnce(previous)
    .mockImplementation(async (input) => batchResponse(requestedIds(input)));
  render(<SavedListingsPage />);

  act(() => {
    removeSavedListing("home-2");
    addSavedListing("home-new");
  });
  expect(await screen.findByText("Saved home-new")).toBeVisible();
  expect(fetchListings.mock.calls[0][1]?.signal?.aborted).toBe(true);
  expect(cards()).toHaveLength(51);

  await act(async () => resolvePrevious(batchResponse([])));
  expect(screen.queryByText("Saved home-2")).toBeNull();
  expect(screen.getByText("Saved home-new")).toBeVisible();
  expect(
    readSavedListings().some(({ listingId }) => listingId === "home-new"),
  ).toBe(true);
  expect(addNotification).not.toHaveBeenCalled();
});

test("offers a keyboard target and a clear next action when nothing is saved", async () => {
  render(<SavedListingsPage />);

  expect(screen.getByRole("link", { name: "Skip to content" })).toHaveAttribute(
    "href",
    "#main-content",
  );
  expect(screen.getByRole("main")).toHaveAttribute("tabindex", "-1");
  expect(
    await screen.findByRole("heading", {
      name: "No saved properties yet",
      level: 2,
    }),
  ).toBeVisible();
  expect(screen.getByRole("link", { name: "Browse rentals" })).toHaveAttribute(
    "href",
    "/properties",
  );
  expect(screen.queryByText("Live updates unavailable")).toBeNull();
  expect(fetchListings).not.toHaveBeenCalled();
});
