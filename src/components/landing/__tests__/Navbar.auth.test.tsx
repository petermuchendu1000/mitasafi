/**
 * Who the public header thinks you are.
 *
 * THE DEFECT THIS GUARDS
 *   This navbar hardcoded "Log In" and "Create Account". It took no props and
 *   read no session, so there was not even a prop to pass the wrong thing to:
 *   a signed-in person saw the same two links on every page it renders. It
 *   renders on /saved, /landlords, /contact, /service-providers and the three
 *   legal pages, and /saved is a page only a signed-in person has any use for.
 *
 *   Its sibling HomeNavbar had the same bug by a different route, through a
 *   prop named showBookings that meant "this is a bookings page". That one is
 *   asserted in HomeNavbar.auth.test.tsx, and the store both of them now read
 *   is asserted in src/hooks/__tests__/useSignedIn.test.tsx.
 *
 * Open the mobile menu before checking its links so the assertions reflect the
 * controls a keyboard or assistive-technology user can actually reach.
 */

import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { Navbar } from "../Navbar";
import { resetSignedInStore } from "@/hooks/useSignedIn";

const SESSION = { user: { id: "u1" } };

// This navbar renders NotificationCenter, which builds a browser client of its
// own. Nothing here is about notifications, so it is taken out of the way, as
// in Navbar.mobile.test.tsx.
jest.mock("@/components/shared/NotificationCenter", () => ({
  NotificationCenter: () => null,
}));

// The `mock` prefix is what lets the hoisted factory reference these.
let mockGetSession: () => Promise<unknown>;
let mockEmitAuthChange: (session: unknown) => void;

jest.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    auth: {
      getSession: () => mockGetSession(),
      onAuthStateChange: (cb: (event: string, s: unknown) => void) => {
        mockEmitAuthChange = (next) => cb("SIGNED_OUT", next);
        return { data: { subscription: { unsubscribe: jest.fn() } } };
      },
    },
  }),
}));

/** A session that never arrives: the first frame of every page load. */
const PENDING = () => new Promise<unknown>(() => {});

function settled(session: unknown) {
  return () => Promise.resolve({ data: { session } });
}

beforeEach(() => {
  resetSignedInStore();
  mockEmitAuthChange = () => {};
  mockGetSession = settled(null);
});

it("offers a signed-in person their dashboard, in both places", async () => {
  mockGetSession = settled(SESSION);
  render(<Navbar />);

  await screen.findByRole("link", { name: "Dashboard" });
  fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
  expect(screen.getAllByRole("link", { name: "Dashboard" })).toHaveLength(2);
  expect(screen.queryByRole("link", { name: "Log In" })).toBeNull();
  expect(screen.queryByRole("link", { name: "Create Account" })).toBeNull();
});

it("sends them to /dashboard, which routes by role", async () => {
  mockGetSession = settled(SESSION);
  render(<Navbar />);

  await waitFor(() =>
    expect(
      screen.getAllByRole("link", { name: "Dashboard" })[0],
    ).toHaveAttribute("href", "/dashboard"),
  );
});

it("offers an anonymous visitor both ways in", async () => {
  render(<Navbar />);

  await screen.findByRole("link", { name: "Log In" });
  fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
  expect(screen.getAllByRole("link", { name: "Log In" })).toHaveLength(2);
  expect(screen.getAllByRole("link", { name: "Create Account" })).toHaveLength(
    2,
  );
  expect(screen.queryByRole("link", { name: "Dashboard" })).toBeNull();
});

it("claims neither before the session is known", () => {
  mockGetSession = PENDING;
  render(<Navbar />);

  expect(screen.queryByRole("link", { name: "Log In" })).toBeNull();
  expect(screen.queryByRole("link", { name: "Create Account" })).toBeNull();
  expect(screen.queryByRole("link", { name: "Dashboard" })).toBeNull();
  // The rest of the header is not held up waiting for it.
  expect(
    screen.getAllByRole("link", { name: /saved properties/i }).length,
  ).toBeGreaterThan(0);
});

it("corrects a header that is already on screen when they sign out", async () => {
  mockGetSession = settled(SESSION);
  render(<Navbar />);
  await screen.findByRole("link", { name: "Dashboard" });
  fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
  expect(screen.getAllByRole("link", { name: "Dashboard" })).toHaveLength(2);

  // onAuthStateChange fires for a sign-out in another tab too, so this must not
  // leave behind a dashboard link that no longer works.
  act(() => mockEmitAuthChange(null));

  expect(screen.queryByRole("link", { name: "Dashboard" })).toBeNull();
  expect(screen.getAllByRole("link", { name: "Log In" })).toHaveLength(2);
});
