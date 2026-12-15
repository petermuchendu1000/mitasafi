/**
 * The sign out route must never answer a GET.
 *
 * This is a regression guard for a measured production bug, not a style rule.
 * Every dashboard sidebar rendered "Sign out" as a Next <Link>, and Next
 * prefetches links in the viewport with a plain GET. The route used to export
 * a GET handler that called signOut(), so opening the dashboard fired a GET at
 * it, the session cookie was cleared, and the next click on any sidebar tab
 * found no session and landed on /login. Against production on 2026-12-15 a
 * single prefetch of /auth/signout answered
 * `set-cookie: sb-<ref>-auth-token=; Max-Age=0` and the request after it
 * redirected to /login?redirectTo=%2Fdashboard%2Flandlord.
 *
 * Prefetchers, crawlers, link scanners and <img> tags all issue GET. None of
 * them issue POST. Next answers 405 for a method this module does not export,
 * which is the right answer for a GET here.
 */

jest.mock("@/lib/supabase/server", () => ({
  createClient: jest.fn(async () => ({ auth: { signOut: jest.fn() } })),
}));

jest.mock("next/navigation", () => ({
  redirect: jest.fn(() => {
    throw new Error("NEXT_REDIRECT");
  }),
}));

import * as signOutRoute from "./route";

describe("the sign out route", () => {
  it("signs out on POST", () => {
    expect(typeof signOutRoute.POST).toBe("function");
  });

  it("exports no handler for any method a prefetcher can send", () => {
    for (const method of ["GET", "HEAD"]) {
      expect(Object.hasOwn(signOutRoute, method)).toBe(false);
      expect((signOutRoute as Record<string, unknown>)[method]).toBeUndefined();
    }
  });

  it("clears the session and sends the caller home", async () => {
    const { createClient } = jest.requireMock("@/lib/supabase/server") as {
      createClient: jest.Mock;
    };
    const { redirect } = jest.requireMock("next/navigation") as {
      redirect: jest.Mock;
    };
    const signOut = jest.fn();
    createClient.mockResolvedValueOnce({ auth: { signOut } });

    await expect(signOutRoute.POST()).rejects.toThrow("NEXT_REDIRECT");

    expect(signOut).toHaveBeenCalledTimes(1);
    expect(redirect).toHaveBeenCalledWith("/");
  });
});
