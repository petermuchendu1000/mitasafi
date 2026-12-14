/**
 * @jest-environment jsdom
 */

/**
 * Who the services header thinks you are.
 *
 * THE DEFECT THIS GUARDS
 *   This was the third header in the repository to decide it without asking.
 *   HomeNavbar used a prop that meant "this is a bookings page" and Navbar
 *   hardcoded the two links; this one hardcoded them in a module-level
 *   AUTH_LINKS literal and took no props at all, so there was not even a seam
 *   a session could have been threaded through.
 *
 *   /services is a public route (route-access.ts:29), so the proxy lets a
 *   signed-in customer land on it and then the header tells them to log in and
 *   get started. Both links are worse than wrong: proxy.ts:303 sends anyone who
 *   already holds a role from /login and /signup back to /dashboard, so the two
 *   affordances in the header were a round trip out of the services funnel.
 *
 * The signed-out pair and the signed-in link are asserted in both the desktop
 * cluster and the mobile sheet, because they are written out separately and a
 * fix applied to one of them is not a fix.
 */

import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { ServicesNavbar } from "../ServicesNavbar";
import { resetSignedInStore } from "@/hooks/useSignedIn";

const SESSION = { user: { id: "u1" } };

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

/** The mobile sheet is not rendered at all until the hamburger is pressed. */
function openMenu() {
  fireEvent.click(screen.getByRole("button", { name: /menu/i }));
}

beforeEach(() => {
  resetSignedInStore();
  mockEmitAuthChange = () => {};
  mockGetSession = settled(null);
});

it("offers a signed-in person their dashboard, in both places", async () => {
  mockGetSession = settled(SESSION);
  render(<ServicesNavbar />);

  await waitFor(() =>
    expect(screen.getByRole("link", { name: "Dashboard" })).toHaveAttribute(
      "href",
      "/dashboard",
    ),
  );
  expect(screen.queryByRole("link", { name: "Log in" })).toBeNull();
  expect(screen.queryByRole("link", { name: "Create account" })).toBeNull();

  openMenu();

  expect(screen.getAllByRole("link", { name: "Dashboard" })).toHaveLength(2);
  expect(screen.queryByRole("link", { name: "Log in" })).toBeNull();
  expect(screen.queryByRole("link", { name: "Create account" })).toBeNull();
});

it("offers an anonymous visitor both ways in", async () => {
  render(<ServicesNavbar />);

  await waitFor(() =>
    expect(screen.getByRole("link", { name: "Log in" })).toBeInTheDocument(),
  );
  openMenu();

  expect(screen.getAllByRole("link", { name: "Log in" })).toHaveLength(2);
  expect(screen.getAllByRole("link", { name: "Create account" })).toHaveLength(2);
  expect(screen.queryByRole("link", { name: "Dashboard" })).toBeNull();
});

it("claims neither before the session is known", () => {
  mockGetSession = PENDING;
  render(<ServicesNavbar />);
  openMenu();

  expect(screen.queryByRole("link", { name: "Log in" })).toBeNull();
  expect(screen.queryByRole("link", { name: "Create account" })).toBeNull();
  expect(screen.queryByRole("link", { name: "Dashboard" })).toBeNull();
  // The rest of the header is not held up waiting for it.
  expect(
    screen.getAllByRole("link", { name: "Pricing" }).length,
  ).toBeGreaterThan(0);
});

it("corrects a header that is already on screen when they sign out", async () => {
  mockGetSession = settled(SESSION);
  render(<ServicesNavbar />);
  openMenu();
  await waitFor(() =>
    expect(screen.getAllByRole("link", { name: "Dashboard" })).toHaveLength(2),
  );

  // onAuthStateChange fires for a sign-out in another tab too.
  act(() => mockEmitAuthChange(null));

  expect(screen.queryByRole("link", { name: "Dashboard" })).toBeNull();
  expect(screen.getAllByRole("link", { name: "Log in" })).toHaveLength(2);
});
