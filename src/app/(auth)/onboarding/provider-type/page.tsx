import { Buffer } from "node:buffer";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { homeFont } from "@/components/landing/home-font";
import { Logo } from "@/components/ui/Logo";
import { getCachedRoles, getCachedUser } from "@/lib/cache/queries";
import { hasRole } from "@/lib/identity/roles";
import { sanitizeRedirectUrl } from "@/lib/security/url-sanitizer";
import { createClient } from "@/lib/supabase/server";
import { ProviderSetupUnavailable } from "../../onboarding-measurement";
import { ProviderTypeForm } from "./ProviderTypeForm";
import styles from "./provider-type.module.css";

export const metadata: Metadata = {
  title: "Provider account type | MitaSafi",
  description: "Choose your MitaSafi provider account type.",
  robots: { index: false, follow: false },
};

const onboardingPath = "/onboarding/provider-type";
const dashboardPath = "/dashboard/provider";

type OnboardingSearchParams = {
  redirectTo?: string | string[];
  continueTo?: string | string[];
};

function getDashboardDestination({
  redirectTo,
  continueTo,
}: OnboardingSearchParams): string {
  const restoredDestination =
    typeof continueTo === "string" && /^[\w-]+$/.test(continueTo)
      ? Buffer.from(continueTo, "base64url").toString("utf8")
      : undefined;
  const destination = sanitizeRedirectUrl(
    typeof redirectTo === "string" ? redirectTo : restoredDestination,
    dashboardPath,
  );
  const pathname = destination.split("?")[0];
  return pathname === "/dashboard" || pathname.startsWith("/dashboard/")
    ? destination
    : dashboardPath;
}

function getOnboardingReturn(destination: string): string {
  if (destination === dashboardPath) return onboardingPath;

  // Login sanitizes the outer URL. Keep the destination's query inside a
  // single URL-safe value so that its parameters survive that round trip.
  const continuation = Buffer.from(destination).toString("base64url");
  return onboardingPath + "?continueTo=" + continuation;
}

async function readProviderSetup(userId: string) {
  const supabase = await createClient();
  return supabase
    .from("service_providers")
    .select("business_type")
    .eq("user_id", userId)
    .maybeSingle();
}

export default async function ProviderTypePage({
  searchParams,
}: {
  searchParams: Promise<OnboardingSearchParams>;
}) {
  const [params, { user }] = await Promise.all([searchParams, getCachedUser()]);
  const destination = getDashboardDestination(params);
  const returnPath = getOnboardingReturn(destination);

  if (!user) redirect("/login?redirectTo=" + encodeURIComponent(returnPath));

  const { roles, error: rolesError } = await getCachedRoles();
  if (!rolesError && !hasRole(roles, "service_provider")) {
    redirect("/dashboard");
  }

  const setup = rolesError ? null : await readProviderSetup(user.id);
  if (setup?.data?.business_type) redirect(destination);

  return (
    <div className={homeFont.variable + " " + styles.page}>
      <header className={styles.header}>
        <Link href="/" className={styles.brand} aria-label="MitaSafi home">
          <Logo variant="icon" size="sm" />
          <span aria-hidden="true">MitaSafi</span>
        </Link>
      </header>
      <main className={styles.content}>
        {!setup || setup.error ? (
          <>
            <ProviderSetupUnavailable />
            <h1 className={styles.heading}>
              We couldn’t load your provider setup
            </h1>
            <a className={styles.retry} href={returnPath}>
              Try again
            </a>
          </>
        ) : (
          <>
            <h1 className={styles.heading}>How do you provide services?</h1>
            <ProviderTypeForm redirectTo={destination} />
          </>
        )}
      </main>
    </div>
  );
}
