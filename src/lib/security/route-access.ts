/**
 * Route access classification.
 *
 * Extracted from src/proxy.ts so it is pure, independently testable, and has a
 * single definition. Previously the arrays and the matching logic lived inline
 * in the proxy, and a defect went unnoticed: '/' was in publicRoutes and was
 * matched with startsWith(), so every pathname matched, every route was
 * treated as public, and the proxy's protected-route branch was unreachable.
 *
 * '/' MUST be compared exactly. Every other entry matches at a path boundary.
 */

import { tenantHomePath } from "@/lib/tenant/account-link";
import { accountDataPath } from "@/lib/account-data/options";
import { sanitizeUUID } from "@/lib/security/sanitize";

export const rentalApplicationsPath = '/dashboard/applications';
export const propertyTeamPath = '/dashboard/team';
export const propertyTeamClaimPath = `${propertyTeamPath}/claim`;
export const customerBookingMessagesPath = "/dashboard/bookings/messages";

/** Routes requiring an authenticated session. */
export const protectedRoutes = ['/dashboard', '/settings', '/admin'] as const;

/** Routes only meaningful to unauthenticated users. */
export const authRoutes = ['/login', '/signup'] as const;

/**
 * Routes that never need a role lookup. '/' is exact-match only; the rest are
 * path prefixes. Note the proxy's own matcher already excludes static assets and
 * `api/`, so `/api/` here is belt-and-braces.
 */
export const publicRoutes = [
  '/',
  '/properties',
  '/find',
  '/listings',
  '/services',
  '/service-providers',
  '/landlords',
  '/contact',
  '/help',
  '/safety',
  '/tenant-rights',
  '/auth/reset-password',
  '/search-alerts/manage',
  '/listing-waitlist/manage',
  '/api/',
  '/onboarding',
] as const;

/**
 * True when the path needs no role lookup.
 * '/' matches only itself; all other entries match at a path boundary.
 */
export function isPublicRoute(pathname: string): boolean {
  if (pathname === '/') return true;
  return publicRoutes.some(
    (route) =>
      route !== '/' &&
      (pathname === route || pathname.startsWith(route.endsWith('/') ? route : route + '/')),
  );
}

/** True when the path requires an authenticated session. */
export function isProtectedRoute(pathname: string): boolean {
  return protectedRoutes.some((route) => pathname.startsWith(route));
}

/** True when the path is a sign-in/sign-up route. */
export function isAuthRoute(pathname: string): boolean {
  return authRoutes.some((route) => pathname.startsWith(route));
}

/** Admin pages use the admin role rather than marketplace roles. */
export function isAdminRoute(pathname: string): boolean {
  return pathname === '/admin' || pathname.startsWith('/admin/');
}

/** Rent pages authorize access to a home separately from marketplace roles. */
export function isTenantHomeRoute(pathname: string): boolean {
  return pathname === tenantHomePath || pathname.startsWith(`${tenantHomePath}/`);
}

export function isBuildingNoticeBoardRoute(pathname: string): boolean {
  const match = /^(?:\/dashboard\/rent\/building-notices\/([^/]+)|\/dashboard\/landlord\/buildings\/([^/]+)\/notices)$/.exec(pathname);
  const id = match?.[1] ?? match?.[2];
  return Boolean(id && id.trim() === id && sanitizeUUID(id));
}

export function isLeaseConversationRoute(pathname: string): boolean {
  const match = /^(?:\/dashboard\/rent\/messages\/([^/]+)|\/dashboard\/landlord\/leases\/([^/]+)\/messages)$/.exec(pathname);
  const id = match?.[1] ?? match?.[2];
  return Boolean(id && id.trim() === id && sanitizeUUID(id));
}

/** Booking pages verify the signed-in account against each booking. */
export function isCustomerBookingAccountRoute(pathname: string): boolean {
  return (
    pathname === '/dashboard/bookings' ||
    pathname === '/dashboard/bookings/laundry' ||
    pathname === customerBookingMessagesPath ||
    /^\/dashboard\/bookings\/[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}(?:\/(?:quote|payment|dispute|review))?$/.test(pathname)
  );
}

/** These pages check session and resource ownership without a marketplace role. */
export function isRoleIndependentAccountRoute(pathname: string): boolean {
  return (
    pathname === '/dashboard/notifications' ||
    pathname === '/dashboard/searches' ||
    pathname === rentalApplicationsPath ||
    pathname === propertyTeamPath ||
    pathname === propertyTeamClaimPath ||
    pathname === accountDataPath ||
    isCustomerBookingAccountRoute(pathname) ||
    isTenantHomeRoute(pathname)
  );
}
