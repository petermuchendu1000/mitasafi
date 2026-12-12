/**
 * Auth Callback Route
 *
 * Handles OAuth redirects from providers (Google) and email confirmations.
 *
 * Multi-Role Flow:
 * - From Signup (new user): Creates profile + role, goes to dashboard
 * - From Signup (existing user, new role): Checks roles, shows warning or adds role
 * - From Login (existing with roles): Goes to dashboard
 * - From Login (existing without roles): Goes to signup to select role
 */

import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import type { UserRole, UserRoleInsert } from "@/types/db-helpers";
import { needsRoleUpgradeWarning } from "@/types/db-helpers";
import {
  normalizeRoleParam,
  readActiveRoles,
  productRoleNames,
  type RoleQueryClient,
} from "@/lib/identity/roles";
import { sanitizeRedirectUrl } from "@/lib/security/url-sanitizer";
import { propertyTeamClaimPath } from "@/lib/security/route-access";
import { SITE_URL } from "@/lib/site/urls";

function loginPath(
  redirectTo: string,
  error?: "auth_failed" | "provisioning_failed",
): string {
  const params = new URLSearchParams();
  if (error) params.set("error", error);
  if (redirectTo !== "/dashboard") params.set("redirectTo", redirectTo);
  const query = params.toString();
  return query ? `/login?${query}` : "/login";
}

function readPendingRedirect(value: string | undefined, fallback: string) {
  if (!value) return fallback;
  try {
    return sanitizeRedirectUrl(decodeURIComponent(value), fallback);
  } catch {
    return fallback;
  }
}

// Helper function to get redirect URL based on role and intent
function getIntentBasedRedirect(
  role: UserRole,
  intent: string | null,
  defaultRedirect: string,
  isNewProvider: boolean = false,
): string {
  // If there's a specific redirect (like a listing page), use that
  if (defaultRedirect !== "/dashboard") {
    return defaultRedirect;
  }
  // Otherwise, use intent-based routing
  if (role === "landlord") {
    if (intent === "list") return "/dashboard/landlord/listings/new";
    if (intent === "manage") return "/dashboard/landlord";
    return "/dashboard/landlord";
  }
  if (role === "service_provider") {
    // NEW providers must choose their type (individual/business) first
    if (isNewProvider) {
      return "/onboarding/provider-type?redirectTo=/dashboard/provider";
    }
    // Existing providers go to dashboard
    return "/dashboard/provider";
  }
  return "/dashboard";
}

export async function GET(request: Request) {
  const requestUrl = new URL(request.url);
  const code = requestUrl.searchParams.get("code");
  // SECURITY: Sanitize all redirect URLs to prevent open redirect attacks
  const redirectTo = sanitizeRedirectUrl(
    requestUrl.searchParams.get("redirectTo"),
    "/dashboard",
  );
  const roleParam = requestUrl.searchParams.get("role"); // Fallback role from URL param
  const intentParam = requestUrl.searchParams.get("intent"); // 'list' | 'manage' | null
  // The origin every redirect below is built from.
  //
  // This was `requestUrl.origin`, and that is wrong wherever a proxy sits in
  // front of the app. Next's standalone server binds to HOSTNAME=0.0.0.0
  // PORT=3000 (set in the Dockerfile), so behind fly-proxy `request.url` is
  // built from the CONTAINER's address, not the public one. Every redirect
  // here became http://0.0.0.0:3000/... and a user who had just signed in
  // with Google successfully was sent to an address no browser can resolve
  // (ERR_ADDRESS_INVALID). Authentication worked; the user was stranded.
  //
  // Deliberately NOT read from x-forwarded-host: that header is supplied by
  // the caller, and building a Location out of it hands an attacker the
  // redirect. Where the site lives is configuration, so it comes from the one
  // module that owns that fact. The PATHS appended below remain untrusted and
  // are separately sanitised by sanitizeRedirectUrl.
  const origin = SITE_URL;

  if (code) {
    const supabase = await createClient();

    // Exchange the code for a session
    const exchange = await supabase.auth
      .exchangeCodeForSession(code)
      .catch(() => null);
    if (!exchange || exchange.error) {
      console.error(
        "Auth callback error:",
        exchange?.error?.code ?? "exchange_failed",
      );
      return NextResponse.redirect(
        `${origin}${loginPath(redirectTo, "auth_failed")}`,
      );
    }

    const { user } = exchange.data;
    if (user) {
      const cookieStore = await cookies();
      const pendingRedirectCookie = cookieStore.get("pendingRedirect");
      const finalRedirect = readPendingRedirect(
        pendingRedirectCookie?.value,
        redirectTo,
      );

      // Team invitation acceptance owns its own phone proof and profile setup.
      // A pending marketplace role from another flow must never change this account.
      if (
        redirectTo === propertyTeamClaimPath ||
        finalRedirect === propertyTeamClaimPath
      ) {
        const response = NextResponse.redirect(
          `${origin}${propertyTeamClaimPath}`,
        );
        response.cookies.delete("pendingRole");
        response.cookies.delete("pendingRedirect");
        return response;
      }

      // Check if user has a profile
      const { data: profileData } = await supabase
        .from("profiles")
        .select("id, primary_role, full_name")
        .eq("id", user.id)
        .single();

      const profile = profileData as {
        id: string;
        primary_role: string | null;
        full_name: string | null;
      } | null;

      // Check existing roles from user_roles table
      const { roles: activeRoles } = await readActiveRoles(
        supabase as unknown as RoleQueryClient,
        user.id,
      );
      const currentRoles: UserRole[] = productRoleNames(activeRoles);

      // Check for pending role from signup flow (cookie takes priority, URL param as fallback)
      const pendingRoleCookie = cookieStore.get("pendingRole");
      const pendingRole = pendingRoleCookie?.value || roleParam; // 'tenant' | 'landlord' | 'provider'

      // pendingRole comes from a COOKIE the user can edit, and from a query
      // parameter. The previous code cast it straight to UserRole with
      // `as UserRole` -- a claim TypeScript cannot check and the user can
      // falsify. normalizeRoleParam validates against the one alias map and
      // returns null for anything else, so an edited cookie now yields "no
      // role" instead of a value the type system vouched for and the database
      // then had to reject.
      const userRole: UserRole | undefined =
        normalizeRoleParam(pendingRole) ?? undefined;

      if (!profile) {
        // New user: the profile and the role in ONE transactional, idempotent
        // call.
        //
        // These used to be two sequential writes, each logged-and-continued. A
        // failure on the first made the second fail by foreign key, and the
        // user was then redirected into a dashboard with no profile at all --
        // which 39 foreign keys now reference. provision_identity does both or
        // neither.
        //
        // It is also why the error below REDIRECTS instead of carrying on.
        // Continuing was the actual defect: a signed-in user with no profile
        // cannot be booked, cannot be paid, cannot hold a role and cannot
        // appear in profiles_public, and nothing told them or us.
        //
        // Because this callback runs on EVERY OAuth login and the function is
        // idempotent, a signup that fails here self-heals on the next login
        // rather than leaving the account permanently broken.
        const { error: provisionError } = await supabase.rpc(
          "provision_identity",
          {
            // undefined, not null: the generated Args type marks the defaulted
            // parameters optional, and omitting a key from the PostgREST body
            // is what makes Postgres apply the SQL default.
            p_email: user.email || "",
            p_phone: user.phone || undefined,
            p_full_name:
              user.user_metadata?.full_name ||
              user.user_metadata?.name ||
              undefined,
            p_avatar_url:
              user.user_metadata?.avatar_url ||
              user.user_metadata?.picture ||
              undefined,
            p_role: userRole ?? undefined,
          },
        );

        if (provisionError) {
          console.error("Error provisioning identity:", provisionError.code);
          await supabase.auth.signOut({ scope: "local" }).catch(() => null);
          const response = NextResponse.redirect(
            `${origin}${loginPath(finalRedirect, "provisioning_failed")}`,
          );
          response.cookies.delete("pendingRole");
          response.cookies.delete("pendingRedirect");
          return response;
        }

        // NOTE: the service_providers row is deliberately NOT created here, and
        // provision_identity does not create it either. isNewProvider below
        // redirects every new provider to /onboarding/provider-type, and
        // setProviderType() creates the row there -- with the service-role
        // client, 23505 race handling, a real business_type and a real phone.
        // Creating it here was premature, and it fabricated a phone number: an
        // OAuth user has no user.phone, so the fallback wrote the company's own
        // support line into a published marketplace contact field. See
        // src/lib/identity/provider-profile.ts.

        // Clear cookies and redirect based on intent
        // If no role was set, this is a basic user - redirect to properties or their original page
        // NEW: Service providers go to type selection first
        const isNewProvider = userRole === "service_provider";
        const targetRedirect = userRole
          ? getIntentBasedRedirect(
              userRole,
              intentParam,
              finalRedirect,
              isNewProvider,
            )
          : finalRedirect !== "/dashboard"
            ? finalRedirect
            : "/properties";
        const response = NextResponse.redirect(`${origin}${targetRedirect}`);
        response.cookies.delete("pendingRole");
        response.cookies.delete("pendingRedirect");
        return response;
      }

      // Existing user with pending role from signup
      if (pendingRole && userRole) {
        // Check if user already has this role
        if (currentRoles.includes(userRole)) {
          // Already has this role - go to original page
          const response = NextResponse.redirect(`${origin}${finalRedirect}`);
          response.cookies.delete("pendingRole");
          response.cookies.delete("pendingRedirect");
          return response;
        }

        // Check if role upgrade needs friction warning
        const warning = needsRoleUpgradeWarning(currentRoles, userRole);
        if (warning) {
          // Store role in cookie for the warning modal on signup page
          // Keep pendingRole and pendingRedirect cookies for the signup page to use
          const redirectParam =
            finalRedirect !== "/dashboard"
              ? `&redirectTo=${encodeURIComponent(finalRedirect)}`
              : "";
          const intentParamStr = intentParam ? `&intent=${intentParam}` : "";
          const response = NextResponse.redirect(
            `${origin}/signup?role=${pendingRole}&showWarning=true${redirectParam}${intentParamStr}`,
          );
          return response;
        }

        // No friction needed - add role directly
        const roleInsert: UserRoleInsert = {
          user_id: user.id,
          role: userRole,
          is_active: true,
          is_verified: false,
        };

        const { error: roleError } = await supabase
          .from("user_roles")
          .insert(roleInsert as never);

        if (roleError) {
          console.error("Error adding user role:", roleError);
        }

        // NOTE: primary_role is NOT maintained here any more. It is derived
        // from user_roles by trigger -- see
        // 20260352000000_primary_role_derived.sql. The insert above is what
        // changes it, and the trigger has already run by the time this returns.
        //
        // What used to be here recomputed the hierarchy in the browser-facing
        // layer and wrote it back, logging-and-continuing on failure. That made
        // profiles.primary_role a second, independently-maintained copy of
        // user_roles that could disagree with it silently -- and it was one of
        // three such writes, the other two in signup/page.tsx.

        // NOTE: as above, the service_providers row is created by
        // setProviderType() at /onboarding/provider-type, which isNewProvider
        // redirects to. The block that used to be here could never succeed:
        // it omitted `phone` (NOT NULL, no default, no BEFORE INSERT trigger)
        // and set `status`, which is not a column of service_providers at all
        // -- the column is `account_status`. Two independent failures, both
        // only logged, so this path silently never created a provider profile.

        // Redirect based on intent or to dashboard with newRole param
        // NEW: Service providers go to type selection first
        const isNewProvider = userRole === "service_provider";
        const targetUrl = getIntentBasedRedirect(
          userRole,
          intentParam,
          finalRedirect,
          isNewProvider,
        );
        const finalUrl =
          targetUrl.startsWith("/dashboard") && !targetUrl.includes("?")
            ? `${targetUrl}?newRole=${userRole}`
            : targetUrl;
        const response = NextResponse.redirect(`${origin}${finalUrl}`);
        response.cookies.delete("pendingRole");
        response.cookies.delete("pendingRedirect");
        return response;
      }

      // No pending role - this is a login flow or basic user signup
      // Users without roles are valid - they're just browsing/saving listings
      // They can still log in and access their saved listings, inquiry history, etc.
      const response = NextResponse.redirect(
        currentRoles.length > 0
          ? // User has roles - go to dashboard or original destination
            `${origin}${finalRedirect}`
          : // User without roles - go to their original destination (e.g., /properties) or default to /properties
            `${origin}${finalRedirect !== "/dashboard" ? finalRedirect : "/properties"}`,
      );
      response.cookies.delete("pendingRole");
      response.cookies.delete("pendingRedirect");
      return response;
    }
  }

  const providerFailed =
    Boolean(code) ||
    requestUrl.searchParams.has("error") ||
    requestUrl.searchParams.has("error_code");
  return NextResponse.redirect(
    `${origin}${loginPath(redirectTo, providerFailed ? "auth_failed" : undefined)}`,
  );
}
