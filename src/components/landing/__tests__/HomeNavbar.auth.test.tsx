/**
 * @jest-environment jsdom
 */

/**
 * Who the navbar thinks you are.
 *
 * THE DEFECT THIS GUARDS
 *   The signed-in branch was chosen by a prop called `showBookings`, which was
 *   never computed from a session anywhere in the repository. It was written as
 *   a literal on the pages under /bookings and /dashboard/bookings and left off
 *   everywhere else, so it meant "this is a bookings page", not "this person is
 *   signed in". A signed-in tenant on the home page, on /properties or on a
 *   listing was shown "Log in" and "Sign up".
 *
 *   The failure mode is quiet: nothing errors, nothing is logged, and on the
 *   handful of pages a developer is most likely to be exercising by hand (the
 *   booking flow) it looked right. So it is asserted here from the session,
 *   both ways, and the third state is asserted too: before the session is
 *   known the navbar must claim neither, because either claim is a wrong
 *   answer printed on the page.
 *
 * WHY THE MOCK IS MUTABLE RATHER THAN RE-REQUIRED
 *   jest.resetModules() between tests would give the component a second copy of
 *   React while this file's render() keeps the first, and its hooks would have
 *   no dispatcher. So the client mock is installed once and its behaviour is
 *   swapped per test, and the hook's module store is cleared by its own reset.
 *
 * Each link is asserted in both places, because the navbar draws the desktop
 * row and the mobile drawer from the same state and a fix applied to one of
 * them is not a fix. The drawer carries `hidden` while it is shut, so it is out
 * of the accessibility tree until openDrawer() opens it, which is also the path
 * the reported screenshot came from.
 */

import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { HomeNavbar } from "../HomeNavbar";
import { resetSignedInStore } from "@/hooks/useSignedIn";

const SIGNED_IN_SESSION = { user: { id: "u1" } };

// Swapped per test, read by the mocked createClient below. The `mock` prefix is
// what lets a jest.mock factory reference them, since the factory is hoisted
// above these declarations.
let mockGetSession: () => Promise<unknown>;
let mockEmitAuthChange: (session: unknown) => void;

// A superset of the client mock in jest.setup.ts, not a replacement for it: a
// bare auth-only mock takes the whole client away from NotificationCenter,
// which the navbar also renders, and the test fails on getUser rather than on
// anything it meant to assert.
jest.mock("@/lib/supabase/client", () => ({
  createClient: () => {
    return {
      auth: {
        getUser: jest
          .fn()
          .mockResolvedValue({ data: { user: null }, error: null }),
        getSession: () => mockGetSession(),
        onAuthStateChange: (cb: (event: string, s: unknown) => void) => {
          mockEmitAuthChange = (next) => cb("SIGNED_OUT", next);
          return { data: { subscription: { unsubscribe: jest.fn() } } };
        },
      },
      from: jest.fn(() => ({
        select: jest.fn().mockReturnThis(),
        insert: jest.fn().mockReturnThis(),
        update: jest.fn().mockReturnThis(),
        eq: jest.fn().mockReturnThis(),
        order: jest.fn().mockReturnThis(),
        limit: jest.fn().mockReturnThis(),
        single: jest.fn().mockResolvedValue({ data: null, error: null }),
      })),
      channel: jest.fn(() => ({
        on: jest.fn().mockReturnThis(),
        subscribe: jest.fn().mockReturnThis(),
      })),
      removeChannel: jest.fn(),
      storage: {
        from: jest.fn(() => ({
          upload: jest.fn().mockResolvedValue({ data: null, error: null }),
          getPublicUrl: jest
            .fn()
            .mockReturnValue({ data: { publicUrl: "https://test/i.jpg" } }),
          remove: jest.fn().mockResolvedValue({ data: null, error: null }),
        })),
      },
    };
  },
}));

/** A session that never arrives: the first frame of every page load. */
const PENDING = () => new Promise<unknown>(() => {});

function settled(session: unknown) {
  return () => Promise.resolve({ data: { session } });
}

/** The hamburger. Until it is pressed the drawer is hidden from queries. */
function openDrawer() {
  fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
}

beforeEach(() => {
  resetSignedInStore();
  mockEmitAuthChange = () => {};
  mockGetSession = settled(null);
});

describe("a signed-in person", () => {
  beforeEach(() => {
    mockGetSession = settled(SIGNED_IN_SESSION);
  });

  it("is not asked to log in", async () => {
    render(<HomeNavbar />);

    await waitFor(() =>
      expect(
        screen.getByRole("link", { name: "Dashboard" }),
      ).toBeInTheDocument(),
    );
    expect(screen.queryByRole("link", { name: "Log in" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Sign up" })).toBeNull();

    openDrawer();

    expect(screen.getAllByRole("link", { name: "Dashboard" })).toHaveLength(2);
    expect(screen.queryByRole("link", { name: "Log in" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Sign up" })).toBeNull();
  });

  it("is sent to /dashboard, which routes by role", async () => {
    render(<HomeNavbar />);

    await waitFor(() =>
      expect(screen.getByRole("link", { name: "Dashboard" })).toHaveAttribute(
        "href",
        "/dashboard",
      ),
    );
  });

  it("is offered the bookings list instead while on a bookings page", async () => {
    render(<HomeNavbar showBookings />);

    await waitFor(() =>
      expect(screen.getByRole("link", { name: "My bookings" })).toHaveAttribute(
        "href",
        "/dashboard/bookings",
      ),
    );
    openDrawer();
    expect(screen.getAllByRole("link", { name: "My bookings" })).toHaveLength(
      2,
    );
  });
});

describe("an anonymous visitor", () => {
  it("is offered both ways in", async () => {
    render(<HomeNavbar />);

    await waitFor(() =>
      expect(screen.getByRole("link", { name: "Log in" })).toBeInTheDocument(),
    );
    openDrawer();

    expect(screen.getAllByRole("link", { name: "Log in" })).toHaveLength(2);
    expect(screen.getAllByRole("link", { name: "Sign up" })).toHaveLength(2);
    expect(screen.queryByRole("link", { name: "Dashboard" })).toBeNull();
  });
});

describe("before the session is known", () => {
  beforeEach(() => {
    mockGetSession = PENDING;
  });

  it("claims neither, rather than guessing", () => {
    render(<HomeNavbar />);
    openDrawer();

    expect(screen.queryByRole("link", { name: "Log in" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Sign up" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Dashboard" })).toBeNull();
    // The rest of the navbar is not held up waiting for it.
    expect(screen.getAllByRole("link", { name: "Rentals" })).toHaveLength(2);
  });

  it("shows the account link at once on a page that cannot be reached signed out", () => {
    render(<HomeNavbar showBookings />);
    openDrawer();

    expect(screen.getAllByRole("link", { name: "My bookings" })).toHaveLength(
      2,
    );
  });
});

describe("signing out", () => {
  beforeEach(() => {
    mockGetSession = settled(SIGNED_IN_SESSION);
  });

  it("corrects a navbar that is already on screen", async () => {
    render(<HomeNavbar />);
    openDrawer();
    await waitFor(() =>
      expect(screen.getAllByRole("link", { name: "Dashboard" })).toHaveLength(
        2,
      ),
    );

    // onAuthStateChange fires for a sign-out in another tab too, so this must
    // not leave behind a dashboard link that no longer works.
    act(() => mockEmitAuthChange(null));

    expect(screen.queryByRole("link", { name: "Dashboard" })).toBeNull();
    expect(screen.getAllByRole("link", { name: "Log in" })).toHaveLength(2);
  });

  it("overrides the assumption made for a bookings page", async () => {
    render(<HomeNavbar showBookings />);
    openDrawer();
    await waitFor(() =>
      expect(screen.getAllByRole("link", { name: "My bookings" })).toHaveLength(
        2,
      ),
    );

    act(() => mockEmitAuthChange(null));

    expect(screen.queryByRole("link", { name: "My bookings" })).toBeNull();
    expect(screen.getAllByRole("link", { name: "Log in" })).toHaveLength(2);
  });
});

// A browser client that cannot be built is asserted on the hook instead, in
// src/hooks/__tests__/useSignedIn.test.tsx. It cannot be asserted here:
// useNotifications.ts:134 builds its own client in a useMemo with no guard, so
// a createClient that throws takes down the whole navbar render before the auth
// slot is reached. That is its own defect and not this one.
