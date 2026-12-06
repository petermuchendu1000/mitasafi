import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { z } from "zod";
import { getCachedRoles } from "@/lib/cache/queries";
import { hasRole } from "@/lib/identity/roles";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { PhoneVerificationForm } from "./PhoneVerificationForm";
import { IdentityVerificationForm } from "./IdentityVerificationForm";
import { RejectedVerificationView } from "./RejectedVerificationView";

export const metadata: Metadata = {
  title: "Verify your provider account | MitaSafi",
  robots: { index: false, follow: false },
};

const verificationPath = "/dashboard/verify-provider";
const dashboardPath = "/dashboard/provider";

function VerificationUnavailable({ retryHref }: { retryHref: string }) {
  return (
    <main className="mx-auto max-w-lg space-y-4 px-4 py-10">
      <h1 className="text-2xl font-semibold">We couldn’t load verification</h1>
      <Link
        href={retryHref}
        className="inline-flex min-h-11 items-center font-semibold text-brand-700"
      >
        Try again
      </Link>
    </main>
  );
}

export default async function ProviderVerifyPage({
  searchParams,
}: {
  searchParams: Promise<{ booking?: string | string[] }>;
}) {
  const { booking } = await searchParams;
  const requestedBooking = z.string().uuid().safeParse(booking);
  const retryHref = requestedBooking.success
    ? `${verificationPath}?booking=${requestedBooking.data}`
    : verificationPath;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) redirect(`/login?redirectTo=${encodeURIComponent(retryHref)}`);

  const { roles, error: rolesError } = await getCachedRoles();
  if (rolesError) return <VerificationUnavailable retryHref={retryHref} />;
  if (!hasRole(roles, "service_provider")) redirect("/dashboard");

  const [{ data: provider, error: providerError }, { data: profile }] =
    await Promise.all([
      supabase
        .from("service_providers")
        .select("id, phone, business_type, is_verified, account_status")
        .eq("user_id", user.id)
        .maybeSingle(),
      supabase.from("profiles").select("phone").eq("id", user.id).maybeSingle(),
    ]);

  if (providerError) return <VerificationUnavailable retryHref={retryHref} />;

  const providerType = z
    .enum(["individual", "company"])
    .safeParse(provider?.business_type);
  if (!provider || !providerType.success) {
    redirect(
      `/onboarding/provider-type?redirectTo=${encodeURIComponent(retryHref)}`,
    );
  }

  if (
    provider.account_status === "suspended" ||
    provider.account_status === "deactivated"
  ) {
    redirect(`${dashboardPath}/settings`);
  }

  const { data: review, error: reviewError } = await supabase
    .from("provider_verification_reviews")
    .select("status, booking_id")
    .eq("provider_id", provider.id)
    .maybeSingle();

  if (reviewError) return <VerificationUnavailable retryHref={retryHref} />;

  const candidateBookingId = requestedBooking.success
    ? requestedBooking.data
    : booking === undefined
      ? review?.booking_id
      : undefined;
  let bookingId: string | undefined;
  if (candidateBookingId) {
    const { data: ownedBooking, error: bookingError } = await supabase
      .from("bookings")
      .select("id")
      .eq("id", candidateBookingId)
      .eq("provider_id", provider.id)
      .maybeSingle();
    if (bookingError) return <VerificationUnavailable retryHref={retryHref} />;
    bookingId = ownedBooking?.id;
  }

  const backHref = bookingId
    ? `${dashboardPath}/jobs/${bookingId}`
    : dashboardPath;
  const backLabel = bookingId ? "Back to booking" : "Dashboard";
  const reviewStatus =
    review?.status ??
    (provider.account_status === "pending_verification"
      ? "pending"
      : provider.account_status === "rejected"
        ? "rejected"
        : null);

  if (
    provider.is_verified &&
    reviewStatus !== "pending" &&
    reviewStatus !== "rejected"
  ) {
    redirect(backHref);
  }

  let phoneVerified = Boolean(
    user.phone_confirmed_at && /^\+?(254|0)[17]\d{8}$/.test(user.phone ?? ""),
  );
  if (!phoneVerified && reviewStatus !== "pending") {
    const { data: proof, error: proofError } = await createAdminClient()
      .from("phone_verifications")
      .select("id")
      .eq("user_id", user.id)
      .eq("status", "verified")
      .not("verified_at", "is", null)
      .limit(1)
      .maybeSingle();
    if (proofError) return <VerificationUnavailable retryHref={retryHref} />;
    phoneVerified = Boolean(proof);
  }

  const formProps = {
    providerId: provider.id,
    providerType: providerType.data,
    userId: user.id,
    bookingId,
  };

  return (
    <div className="min-h-screen bg-gray-50">
      <header className="border-b border-gray-200 bg-white">
        <div className="mx-auto flex h-14 max-w-7xl items-center justify-between gap-3 px-4 sm:px-6 lg:px-8">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/logo/mitasafi-logo-teal.svg"
            alt="MitaSafi"
            className="h-8"
          />
          <Link
            href={backHref}
            prefetch={false}
            className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-brand-700"
          >
            <ArrowLeft size={16} aria-hidden="true" /> {backLabel}
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-md px-4 py-10">
        {reviewStatus === "pending" ? (
          <>
            <h1 className="text-2xl font-semibold text-gray-900">
              Verification under review
            </h1>
            <p className="mt-3 text-gray-600">
              We received your documents and will notify you when we finish
              reviewing them.
            </p>
            {bookingId && (
              <p className="mt-3 text-gray-600">
                You can review the request now and confirm the job once you’re
                approved.
              </p>
            )}
          </>
        ) : !phoneVerified ? (
          <>
            <h1 className="text-2xl font-semibold text-gray-900">
              Verify your phone
            </h1>
            <p className="mt-2 text-sm text-gray-600">
              We’ll send a six-digit code. The number you verify here stays
              private.
            </p>
            <div className="mt-5 rounded-xl border border-gray-200 bg-white p-4 sm:p-6">
              <PhoneVerificationForm
                initialPhone={user.phone || profile?.phone || provider.phone}
                userId={user.id}
              />
            </div>
          </>
        ) : reviewStatus === "rejected" ? (
          <RejectedVerificationView {...formProps} />
        ) : (
          <>
            <h1 className="text-2xl font-semibold text-gray-900">
              Verify your identity
            </h1>
            <p className="mt-2 text-sm text-gray-600">
              {providerType.data === "company"
                ? "Upload your business registration and KRA PIN certificates."
                : "Upload your national ID and a selfie holding it."}
            </p>
            <div className="mt-5">
              <IdentityVerificationForm {...formProps} />
            </div>
          </>
        )}
      </main>
    </div>
  );
}
