import {
  normalizeTeamWorkspaceQuery,
  teamWorkspaceHref,
} from "@/lib/landlord/team-workspace-url";
import {
  customerBookingMessagesPath,
  isAdminRoute,
  isBuildingNoticeBoardRoute,
  isLeaseConversationRoute,
  propertyTeamClaimPath,
  propertyTeamPath,
} from "@/lib/security/route-access";
import {
  inquiryHighlight,
  landlordInquiryInboxHref,
  landlordInquiryInboxPath,
} from "@/lib/listings/inquiry-navigation";
import { sanitizeUUID } from "@/lib/security/sanitize";
import {
  adminUserHref,
  adminUsersHref,
  adminUsersPath,
  normalizeAdminUserSearch,
} from "@/lib/services/admin-user-directory-model";
import { isRentalApplicationContinuation, rentalApplicationIntentParam } from "@/lib/listings/application-intent";
import {
  customerServicesOverviewPath,
  customerServicesViewPath,
  tenantHomePath,
} from "@/lib/tenant/account-link";
import { tenantHomeReturnPath, tenantHomeSelection } from "@/lib/tenant/home-navigation";

/**
 * URL Sanitization Utilities
 *
 * Prevents open redirect vulnerabilities by validating redirect URLs.
 * All redirectTo parameters should be sanitized before use.
 */

// Allowed paths that can be redirected to.
//
// '/bookings' was missing until 2026-11-30, and that was a real broken link, not a
// theoretical gap: bookings/[id]/confirmation/page.tsx sends a signed-out visitor to
// /login?redirectTo=/bookings/{id}/confirmation, and it has done so since the initial
// commit. The path was refused and the visitor landed on /dashboard after logging in
// instead of on the booking they followed a link to. The two private copies of this
// control that used to live in login and signup dropped it too, so consolidating them
// did not cause this and did not fix it either.
//
// Adding a prefix here widens what a redirect may target, so it is a security change:
// only ever add a first-party path, and never one that performs an action on GET.
// BLOCKED_PATHS below still applies on top of this list.
const ALLOWED_REDIRECT_PREFIXES = [
  "/dashboard",
  "/properties",
  "/listings",
  "/services",
  "/service-providers",
  "/saved",
  "/onboarding",
  "/bookings",
];

// Paths that should never be redirected to from untrusted input
const BLOCKED_PATHS = ["/api/", "/auth/callback", "/auth/signout"];

/**
 * Sanitize a redirect URL to prevent open redirect attacks.
 *
 * Rules:
 * 1. Must be a relative path (starts with /)
 * 2. Cannot contain protocol (http://, https://, //)
 * 3. Must start with an allowed prefix
 * 4. Cannot contain blocked paths
 * 5. Cannot contain encoded characters that could bypass checks
 *
 * @param url - The URL to sanitize
 * @param fallback - Fallback URL if sanitization fails (default: /dashboard)
 * @returns Sanitized URL or fallback
 */
export function sanitizeRedirectUrl(
  url: string | null | undefined,
  fallback: string = "/dashboard",
): string {
  // No URL provided
  if (!url) {
    return fallback;
  }

  // These destinations have fixed paths and typed filters. Keep punctuation
  // encoded as query data across sign-in and authentication callbacks.
  const [withoutFragment] = url.split("#", 1);
  const [pathname] = withoutFragment.split("?", 1);
  if (pathname === customerBookingMessagesPath)
    return customerBookingMessagesPath;
  if (pathname === landlordInquiryInboxPath) {
    const input = new URLSearchParams(withoutFragment.slice(pathname.length));
    return landlordInquiryInboxHref(
      inquiryHighlight(input.getAll("highlight")),
    );
  }
  // The invitation code belongs in the form body, with no URL parameters.
  if (pathname === propertyTeamClaimPath) return propertyTeamClaimPath;
  if (pathname === propertyTeamPath) {
    const input = new URLSearchParams(
      withoutFragment.slice(propertyTeamPath.length),
    );
    const value = (name: string) => {
      const entries = input.getAll(name);
      return entries.length === 1 ? entries[0] : entries;
    };
    return teamWorkspaceHref(
      normalizeTeamWorkspaceQuery({
        assignment: value("assignment"),
        properties: value("properties"),
        repairs: value("repairs"),
      }),
    );
  }
  if (pathname === "/dashboard") {
    const input = new URLSearchParams(withoutFragment.slice(pathname.length));
    if (input.has("view")) {
      const views = input.getAll("view");
      if (views.length !== 1 || views[0] !== "services") return pathname;
      const roles = input.getAll("activeRole");
      return roles.length === 1 && roles[0] === "tenant"
        ? customerServicesOverviewPath
        : customerServicesViewPath;
    }
  }
  if (pathname === tenantHomePath) {
    const input = new URLSearchParams(withoutFragment.slice(pathname.length));
    return tenantHomeReturnPath(tenantHomeSelection(input));
  }
  if (isBuildingNoticeBoardRoute(pathname) || isLeaseConversationRoute(pathname)) {
    const input = new URLSearchParams(withoutFragment.slice(pathname.length));
    const cursor = input.getAll("before");
    const before = cursor.length === 1 ? sanitizeUUID(cursor[0]) : null;
    return before ? `${pathname}?before=${before}` : pathname;
  }
  const accountPart = pathname.startsWith(adminUsersPath + "/")
    ? pathname.slice(adminUsersPath.length + 1)
    : null;
  const accountId = accountPart?.length === 36 ? sanitizeUUID(accountPart) : null;
  if (pathname === adminUsersPath || accountId) {
    const input = new URLSearchParams(withoutFragment.slice(pathname.length));
    const search = normalizeAdminUserSearch({
      q: input.getAll("q"),
      category: input.getAll("category"),
      status: input.getAll("status"),
      page: input.getAll("page"),
    });
    return accountId ? adminUserHref(accountId, search) : adminUsersHref(search);
  }
  const queryStart = url.indexOf("?");
  const path = queryStart === -1 ? url : url.slice(0, queryStart);
  if (
    queryStart >= 0 &&
    ["/admin/providers", "/admin/services"].includes(path)
  ) {
    const input = new URLSearchParams(
      url.slice(queryStart + 1).split("#", 1)[0],
    );
    const output = new URLSearchParams();
    const catalog = path === "/admin/services";
    const providerValues = input.getAll("provider");
    const providerId = !catalog && providerValues.length === 1
      ? sanitizeUUID(providerValues[0])
      : null;
    if (providerId) {
      return path + "?" + new URLSearchParams({ provider: providerId });
    }
    const kind = input.get("kind");
    if (
      catalog &&
      kind &&
      ["service", "category", "subcategory"].includes(kind)
    ) {
      output.set("kind", kind);
    }
    const query = input.get("q")?.trim().slice(0, 100);
    if (query && !/[<>\u0000-\u001f\u007f]/.test(query)) output.set("q", query);
    const status = input.get("status");
    const statuses = catalog
      ? ["published", "unpublished"]
      : ["active", "suspended", "other"];
    if (status && statuses.includes(status)) output.set("status", status);
    const page = input.get("page");
    if (page && /^[1-9]\d{0,6}$/.test(page) && Number(page) <= 1_000_000) {
      output.set("page", page);
    }
    if (catalog) {
      const edit = input.get("edit");
      if (edit && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(edit)) {
        output.set("edit", edit);
      } else if (input.get("new") === "1") {
        output.set("new", "1");
      }
    }
    const queryString = output.toString();
    return queryString ? `${path}?${queryString}` : path;
  }

  try {
    // Decode URL to catch encoded bypass attempts
    const decoded = decodeURIComponent(url);

    // Must start with single /
    if (!decoded.startsWith("/") || decoded.startsWith("//")) {
      console.warn(`[Security] Blocked redirect - invalid path start: ${url}`);
      return fallback;
    }

    // Block protocol handlers (javascript:, data:, etc.)
    if (decoded.includes(":")) {
      console.warn(`[Security] Blocked redirect - contains protocol: ${url}`);
      return fallback;
    }

    // Block double-encoded paths
    if (decoded.includes("%")) {
      console.warn(`[Security] Blocked redirect - double encoded: ${url}`);
      return fallback;
    }

    // Block path traversal
    if (decoded.includes("..")) {
      console.warn(`[Security] Blocked redirect - path traversal: ${url}`);
      return fallback;
    }

    // Check against blocked paths
    for (const blocked of BLOCKED_PATHS) {
      if (decoded.toLowerCase().includes(blocked.toLowerCase())) {
        console.warn(`[Security] Blocked redirect - blocked path: ${url}`);
        return fallback;
      }
    }

    // Check against allowed prefixes
    const isAllowed = ALLOWED_REDIRECT_PREFIXES.some((prefix) =>
      decoded.toLowerCase().startsWith(prefix.toLowerCase()),
    );

    const urlObj = new URL(decoded, "http://localhost");
    if (!isAllowed && !isAdminRoute(urlObj.pathname)) {
      console.warn(`[Security] Blocked redirect - not in allowed list: ${url}`);
      return fallback;
    }

    // Sanitize query params before preserving the continuation.
    const cleanPath = urlObj.pathname;
    // Only an exact claim path can opt into its distinct authentication flow.
    if (cleanPath === propertyTeamClaimPath) return fallback;

    // Rebuild with only safe query params
    const safeParams = new URLSearchParams();
    urlObj.searchParams.forEach((value, key) => {
      if (
        key === rentalApplicationIntentParam &&
        !isRentalApplicationContinuation(`${cleanPath}${urlObj.search}`)
      ) return;
      // Only allow alphanumeric param names and simple values
      if (
        /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(key) &&
        !value.includes("<") &&
        !value.includes(">")
      ) {
        safeParams.set(key, value);
      }
    });

    const queryString = safeParams.toString();
    return queryString ? `${cleanPath}?${queryString}` : cleanPath;
  } catch (error) {
    console.warn(`[Security] Blocked redirect - parse error: ${url}`, error);
    return fallback;
  }
}

/**
 * Validate that a URL is safe for internal redirect.
 * Does not sanitize - just returns true/false.
 */
export function isValidRedirectUrl(url: string | null | undefined): boolean {
  if (!url) return false;

  try {
    const sanitized = sanitizeRedirectUrl(url, "__INVALID__");
    return sanitized !== "__INVALID__";
  } catch {
    return false;
  }
}

/**
 * Build a safe redirect URL with parameters.
 * Ensures the base path is allowed and params are sanitized.
 */
export function buildSafeRedirectUrl(
  basePath: string,
  params?: Record<string, string | undefined>,
): string {
  // Validate base path
  const safePath = sanitizeRedirectUrl(basePath, "/dashboard");

  if (!params || safePath === propertyTeamClaimPath) return safePath;

  // Build query string with safe params only
  const searchParams = new URLSearchParams();

  for (const [key, value] of Object.entries(params)) {
    if (value && /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(key)) {
      // Sanitize value - no HTML, no protocols
      const safeValue = value
        .replace(/[<>]/g, "")
        .replace(/javascript:/gi, "")
        .replace(/data:/gi, "");
      searchParams.set(key, safeValue);
    }
  }

  const queryString = searchParams.toString();
  return queryString ? `${safePath}?${queryString}` : safePath;
}
