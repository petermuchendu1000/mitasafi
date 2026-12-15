/**
 * The landlord sidebar's sign out control.
 *
 * WHY THIS EXISTS
 *   Sign out was a Next <Link href="/auth/signout">, in both the desktop rail
 *   and the mobile drawer. Next prefetches links in the viewport with a plain
 *   GET, and the route answered GET by calling signOut(). So opening the
 *   landlord dashboard quietly ended the session, and the next click on any
 *   sidebar tab found no session and went to /login. The owner reported it as
 *   "clicking any tab in the sidebar takes the user to the signin page".
 *
 *   Measured against production on 2026-12-15: with a valid session,
 *   /dashboard/landlord answered 200; one prefetch of /auth/signout answered
 *   `set-cookie: sb-<ref>-auth-token=; Max-Age=0`; the very next request to
 *   /dashboard/landlord answered 307 to /login?redirectTo=%2Fdashboard%2Flandlord.
 *
 *   Nothing failed while this was broken. A <Link> to a real route type-checks
 *   and lints clean, and no test asked which HTTP method ends a session. That
 *   is why the only thing that catches it coming back is a test that says so.
 */

import { render, screen, within } from "@testing-library/react";
import { LandlordSidebar } from "../LandlordSidebar";

jest.mock("next/navigation", () => ({
  usePathname: () => "/dashboard/landlord",
}));

// jsdom ships <dialog> without showModal/close, and no matchMedia at all.
// Same shims AdminShell's test installs, so the drawer can render here.
beforeAll(() => {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    configurable: true,
    value: jest.fn((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
      addListener: jest.fn(),
      removeListener: jest.fn(),
      dispatchEvent: jest.fn(),
    })),
  });
  Object.defineProperties(HTMLDialogElement.prototype, {
    showModal: {
      configurable: true,
      value(this: HTMLDialogElement) {
        this.setAttribute("open", "");
      },
    },
    close: {
      configurable: true,
      value(this: HTMLDialogElement) {
        this.removeAttribute("open");
        this.dispatchEvent(new Event("close"));
      },
    },
  });
});

const profile = {
  name: "Test Landlord",
  email: "landlord@example.test",
  isVerified: true,
  role: "landlord" as const,
};

describe("LandlordSidebar sign out", () => {
  it("submits a POST and is never a link, on the desktop rail", () => {
    render(<LandlordSidebar profile={profile} />);

    const signOut = screen.getAllByRole("button", { name: "Sign Out" })[0];
    expect(signOut).toHaveAttribute("type", "submit");

    const form = signOut.closest("form");
    expect(form).toHaveAttribute("action", "/auth/signout");
    expect(form).toHaveAttribute("method", "post");
  });

  it("routes no sidebar link at /auth/signout, in either layout", () => {
    render(<LandlordSidebar profile={profile} isMobileOpen />);

    // Any anchor pointing here is prefetchable, whatever it is labelled and
    // whichever layout renders it.
    for (const link of screen.getAllByRole("link")) {
      expect(link.getAttribute("href")).not.toBe("/auth/signout");
    }
  });

  it("keeps sign out reachable in the mobile drawer", () => {
    render(<LandlordSidebar profile={profile} isMobileOpen />);

    const drawer = within(screen.getByRole("dialog"));
    const signOut = drawer.getByRole("button", { name: "Sign Out" });
    expect(signOut.closest("form")).toHaveAttribute("action", "/auth/signout");
    expect(signOut.closest("form")).toHaveAttribute("method", "post");
  });
});
