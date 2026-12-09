"use client";

/**
 * Whether the person looking at the page is signed in.
 *
 * WHY THIS EXISTS
 *   The navbars decided it from a prop called `showBookings`, which was never
 *   computed from a session anywhere in the repository. It was a hardcoded
 *   literal, written on the handful of pages under /bookings and
 *   /dashboard/bookings and left off everywhere else, so it meant "this is a
 *   bookings page", not "this person is signed in". The result was that a
 *   signed-in tenant on the home page, on /properties, on a listing or on
 *   /saved was shown "Log in" and "Sign up".
 *
 *   Passing a session down instead would have meant touching 27 call sites, and
 *   eight of them are loading.tsx, error.tsx and not-found.tsx files, which
 *   render before or instead of any data fetch and have no session to pass. So
 *   the navbar asks for itself.
 *
 * THREE STATES, NOT TWO
 *   null means "not known yet", and it is what the server renders. A boolean
 *   guess during server rendering would be a guess printed on the page: either
 *   a signed-in person sees "Log in" again for a moment, or an anonymous
 *   visitor sees a dashboard link they cannot use. Callers render nothing in
 *   that slot until it resolves, which happens on the first client tick because
 *   getSession reads the stored session rather than asking the network.
 *
 * WHY getSession AND NOT getUser
 *   getUser round-trips to Supabase to revalidate the token, which is right
 *   before trusting an identity and wrong for deciding which link to draw. This
 *   value picks a label and a destination, nothing more; every page it leads to
 *   checks auth on the server itself. A session that has expired in storage can
 *   therefore show "Dashboard" for one navigation, and that navigation lands on
 *   the login page, which is the same place "Log in" would have gone.
 *
 * WHY A MODULE-LEVEL STORE
 *   useSyncExternalStore compares snapshots with Object.is on every render, so
 *   the snapshot has to be stable. A boolean or null is a primitive, so equality
 *   holds by value and the caching question cannot be got wrong. This is the
 *   same shape as lib/saved-listings/store.ts and useUnreadNotificationCount.
 *   One subscription serves every navbar on the page.
 */

import { useSyncExternalStore } from "react";
import { createClient } from "@/lib/supabase/client";

type SignedIn = boolean | null;

let state: SignedIn = null;
let started = false;
const listeners = new Set<() => void>();

function set(next: boolean) {
  if (state === next) return;
  state = next;
  listeners.forEach((listener) => listener());
}

/**
 * Begin watching, once per page load.
 *
 * onAuthStateChange fires on sign in, sign out, token refresh and on a change
 * made in another tab, so signing out in one tab corrects the navbar in the
 * others rather than leaving a dashboard link that no longer works.
 */
function start() {
  if (started || typeof window === "undefined") return;
  started = true;

  try {
    const supabase = createClient();
    supabase.auth
      .getSession()
      .then(({ data }) => set(Boolean(data.session)))
      .catch(() => set(false));
    supabase.auth.onAuthStateChange((_event, session) => set(Boolean(session)));
  } catch {
    // A browser client that cannot be built is no way to know, and "Log in" is
    // the safer of the two things to show someone whose session we cannot read:
    // it leads somewhere useful either way, where a dashboard link shown to an
    // anonymous visitor does not.
    set(false);
  }
}

function subscribe(onChange: () => void) {
  start();
  listeners.add(onChange);
  return () => {
    listeners.delete(onChange);
  };
}

/**
 * Forget the session and the subscription. For tests.
 *
 * The store is module-level so that one subscription serves every navbar on the
 * page, which also means it outlives a single test. Resetting the module
 * registry instead would hand the component a second copy of React and its
 * hooks would have no dispatcher, so the reset is here. This mirrors
 * LocalStore.invalidate in lib/browser-storage/local-store.ts.
 */
export function resetSignedInStore() {
  state = null;
  started = false;
  listeners.clear();
}

const read = () => state;

/** There is no session on the server; render as if it is not yet known. */
const serverSnapshot = () => null;

/**
 * true, false, or null while it is still being read.
 *
 * `assume` is for routes that cannot be reached signed out, such as anything
 * under /dashboard. It removes the one frame of "not known yet" on exactly the
 * pages where the answer is already certain, and it is only a starting value:
 * a real sign-out still corrects it.
 */
export function useSignedIn(assume?: boolean): SignedIn {
  const value = useSyncExternalStore(subscribe, read, serverSnapshot);
  return value === null && assume !== undefined ? assume : value;
}
