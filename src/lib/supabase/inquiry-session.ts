/**
 * Session classification for the public inquiry route.
 *
 * This module deliberately has no Next.js or Supabase runtime imports so its
 * boundary cases can be tested with Node's built-in test runner. The cookie
 * naming and chunk rules mirror the pinned @supabase/supabase-js 2.89.0 and
 * @supabase/ssr 0.8.0 implementations used by Mitasafi.
 */

export type InquirySessionClassification =
  | { kind: "verified"; userId: string }
  | { kind: "guest" }
  | { kind: "invalid" }
  | { kind: "unavailable" };

type AuthErrorShape = {
  name?: unknown;
  status?: unknown;
};

function isAuthError(error: unknown): error is AuthErrorShape {
  return typeof error === "object" && error !== null && "__isAuthError" in error;
}

/** Mirror auth-js 2.89.0's name plus AuthError-brand check. */
export function isAuthSessionMissingError(error: unknown): boolean {
  return isAuthError(error) && error.name === "AuthSessionMissingError";
}

/** Mirror auth-js 2.89.0's retryable-fetch error guard. */
export function isRetryableAuthError(error: unknown): boolean {
  return isAuthError(error) && error.name === "AuthRetryableFetchError";
}

/**
 * Return the default storage/cookie key derived by supabase-js 2.89.0.
 * Current Mitasafi browser and server helpers supply no storageKey or
 * cookieOptions.name override. Adding either override requires updating this
 * derivation and its tests in the same change.
 */
export function supabaseAuthStorageKey(supabaseUrl: string): string {
  const trimmedUrl = supabaseUrl?.trim();
  if (!trimmedUrl) {
    throw new Error("supabaseUrl is required.");
  }
  if (!trimmedUrl.match(/^https?:\/\//i)) {
    throw new Error("Invalid supabaseUrl: Must be a valid HTTP or HTTPS URL.");
  }

  const baseUrl = new URL(
    trimmedUrl.endsWith("/") ? trimmedUrl : `${trimmedUrl}/`,
  );
  return `sb-${baseUrl.hostname.split(".")[0]}-auth-token`;
}

/** Mirror @supabase/ssr 0.8.0's base-key and numeric-chunk matching. */
export function isSupabaseAuthCookieName(
  cookieName: string,
  storageKey: string,
): boolean {
  if (cookieName === storageKey) {
    return true;
  }

  const prefix = `${storageKey}.`;
  if (!cookieName.startsWith(prefix)) {
    return false;
  }

  const suffix = cookieName.slice(prefix.length);
  return suffix === "0" || /^[1-9][0-9]*$/.test(suffix);
}

export function hasSupabaseAuthCookie(
  cookieNames: readonly string[],
  supabaseUrl: string,
): boolean {
  const storageKey = supabaseAuthStorageKey(supabaseUrl);
  return cookieNames.some((name) => isSupabaseAuthCookieName(name, storageKey));
}

/**
 * Classify only the result of auth.getUser(); never accept a body user_id.
 *
 * A guest is allowed only when the original request had no Supabase auth
 * cookie (including numeric chunks) and getUser returned the branded
 * AuthSessionMissingError with no user. The same error with a cookie present
 * can mean a terminated server-side session, so it is invalid, not guest.
 * Retryable failures are unavailable in both cases. Every other non-verified
 * result is invalid. Thrown exceptions are handled by the route as unavailable.
 */
export function classifyInquirySession(input: {
  cookiePresent: boolean;
  user: { id?: unknown } | null | undefined;
  error: unknown;
}): InquirySessionClassification {
  const { cookiePresent, user, error } = input;
  const userId =
    typeof user === "object" && user !== null && "id" in user
      ? user.id
      : null;

  if (
    (error === null || error === undefined) &&
    typeof userId === "string" &&
    userId.length > 0
  ) {
    return { kind: "verified", userId };
  }

  if (
    !cookiePresent &&
    (user === null || user === undefined) &&
    isAuthSessionMissingError(error)
  ) {
    return { kind: "guest" };
  }

  if (isRetryableAuthError(error)) {
    return { kind: "unavailable" };
  }

  return { kind: "invalid" };
}
