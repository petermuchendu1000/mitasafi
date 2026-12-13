"use client";

import { useState, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { trackGrowth } from "@/lib/analytics/use-growth";
import { createClient } from "@/lib/supabase/client";
import { readActiveRoles, type RoleQueryClient } from "@/lib/identity/roles";
import {
  usePageLoadPerformance,
  useComponentPerformance,
  useMeasureAsync,
} from "@/lib/performance";
// The open-redirect control, from the one module that owns it. A private
// `sanitizeClientRedirectUrl` used to live here and byte-identically in
// signup/page.tsx, so the shared module was bypassed by the two busiest entry
// points and all three had already diverged. The shared one is strictly
// stronger: it also blocks double-encoding, refuses /api/ and the auth routes,
// filters query parameters, and allows /service-providers and /onboarding.
import { sanitizeRedirectUrl } from "@/lib/security/url-sanitizer";
import { isCustomerServicesView } from "@/lib/tenant/account-link";
import {
  isPublicRoute,
  isRoleIndependentAccountRoute,
  propertyTeamClaimPath,
} from "@/lib/security/route-access";
import { AuthPanel, AuthHeading, AuthLoading } from "../AuthPanel";
import { trackAuthFailure, useOnboardingView } from "../onboarding-measurement";
import {
  AuthCode,
  AuthError,
  AuthMethods,
  formatPhoneNumber,
  validateKenyanPhone,
} from "../AuthMethods";
import styles from "../auth.module.css";

type SignInFailure = {
  issue: "google" | "callback" | "phone" | "code";
  message: string;
};

function smsFailure(status?: number): SignInFailure {
  return {
    issue: "phone",
    message:
      status === 429
        ? "Too many code requests. Wait a few minutes before trying again."
        : "We couldn’t send a code. Check the number and try again.",
  };
}

export default function LoginPage() {
  return (
    <Suspense fallback={<AuthLoading mode="login" />}>
      <LoginPageContent />
    </Suspense>
  );
}

function LoginPageContent() {
  useOnboardingView("signin_view");
  const router = useRouter();
  const searchParams = useSearchParams();
  // SECURITY: Sanitize redirect URL to prevent open redirect attacks
  const redirectTo = sanitizeRedirectUrl(searchParams.get("redirectTo"));
  const claimingTeam = redirectTo === propertyTeamClaimPath;

  // 🔍 PERFORMANCE: Track component performance
  usePageLoadPerformance();
  useComponentPerformance("LoginPage");
  const measureAsync = useMeasureAsync();

  const [phoneNumber, setPhoneNumber] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [touched, setTouched] = useState(false);
  const [failure, setFailure] = useState<SignInFailure | null>(() => {
    const returnedError = searchParams.get("error");
    return returnedError === "auth_failed" ||
      returnedError === "provisioning_failed"
      ? {
          issue: "callback",
          message:
            "We couldn’t finish signing you in. Try again from this page.",
        }
      : null;
  });
  const [otpSent, setOtpSent] = useState(false);
  const [otp, setOtp] = useState("");
  const [codeStatus, setCodeStatus] = useState("");
  const [restorePhoneFocus, setRestorePhoneFocus] = useState(false);
  const [noAccountFound, setNoAccountFound] = useState(false);

  const supabase = createClient();

  // Validate phone number
  const phoneValidation = validateKenyanPhone(phoneNumber);
  const phoneError = touched ? phoneValidation : null;

  const handlePhoneChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const formatted = formatPhoneNumber(e.target.value);
    setPhoneNumber(formatted);
    setFailure(null);
  };

  const handleGoogleLogin = async () => {
    if (isLoading) return;
    trackGrowth("onboarding", "signin_submit");
    setIsLoading(true);
    setFailure(null);

    try {
      await measureAsync("google-oauth", async () => {
        const { data, error } = await supabase.auth.signInWithOAuth({
          provider: "google",
          options: {
            redirectTo: `${window.location.origin}/auth/callback?redirectTo=${encodeURIComponent(redirectTo)}`,
          },
        });

        if (error || !data?.url) {
          if (error) trackAuthFailure("signin", error);
          else trackGrowth("onboarding", "signin_unavailable");
          setFailure({
            issue: "google",
            message:
              "We couldn’t connect to Google. Try again or use your mobile number.",
          });
          setIsLoading(false);
        } else {
          trackGrowth("onboarding", "signin_google_handoff");
        }
      });
      // If no error, user will be redirected to Google
    } catch {
      trackGrowth("onboarding", "signin_unavailable");
      setFailure({
        issue: "google",
        message:
          "We couldn’t connect to Google. Try again or use your mobile number.",
      });
      setIsLoading(false);
    }
  };

  const handlePhoneSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isLoading) return;
    trackGrowth("onboarding", "signin_submit");
    setTouched(true);
    setFailure(null);

    if (phoneValidation) {
      trackGrowth("onboarding", "signin_validation_failed");
      return;
    }

    setIsLoading(true);
    const cleanedPhone = phoneNumber.replace(/\D/g, "");
    const fullPhone = `+254${cleanedPhone}`;

    try {
      const { error } = await supabase.auth.signInWithOtp({
        phone: fullPhone,
        options: { shouldCreateUser: false },
      });

      if (error) {
        trackAuthFailure("signin", error);
        setFailure(smsFailure(error.status));
      } else {
        trackGrowth("onboarding", "signin_code_sent");
        setOtpSent(true);
      }
    } catch {
      trackGrowth("onboarding", "signin_unavailable");
      setFailure(smsFailure());
    } finally {
      setIsLoading(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isLoading) return;
    trackGrowth("onboarding", "signin_submit");
    setCodeStatus("");
    setFailure(null);

    if (otp.length !== 6) {
      trackGrowth("onboarding", "signin_validation_failed");
      setFailure({
        issue: "code",
        message: "Enter the 6-digit code from your text message.",
      });
      return;
    }

    setIsLoading(true);
    const cleanedPhone = phoneNumber.replace(/\D/g, "");
    const fullPhone = `+254${cleanedPhone}`;

    try {
      await measureAsync("otp-verification", async () => {
        const { data, error } = await supabase.auth.verifyOtp({
          phone: fullPhone,
          token: otp,
          type: "sms",
        });

        if (error) {
          trackAuthFailure("signin", error);
          setFailure({
            issue: "code",
            message:
              error.code === "otp_expired"
                ? "That code has expired. Request a new code."
                : "That code didn’t work. Check the latest text or request a new code.",
          });
        } else if (claimingTeam && data.user && data.session) {
          // The claim checks the verified number and may finish creating a
          // phone-only profile. Keep this session even when no profile exists.
          trackGrowth("onboarding", "signin_success");
          router.push(propertyTeamClaimPath);
        } else if (data.user && !claimingTeam) {
          // One shared read. A user with no roles is a normal state -- they
          // are browsing and saving listings -- so an empty list is not an
          // error here.
          const { roles, error: rolesError } = await readActiveRoles(
            supabase as unknown as RoleQueryClient,
            data.user.id,
          );

          if (roles.length === 0) {
            // Check if profile exists
            const { data: profile, error: profileError } = await supabase
              .from("profiles")
              .select("id")
              .eq("id", data.user.id)
              .single();

            if (!profile) {
              await supabase.auth.signOut({ scope: "local" });
              if (
                rolesError ||
                (profileError && profileError.code !== "PGRST116")
              ) {
                trackGrowth("onboarding", "signin_unavailable");
                setFailure({
                  issue: "callback",
                  message:
                    "We couldn’t open your account. Try signing in again.",
                });
              } else {
                trackGrowth("onboarding", "signin_validation_failed");
                setNoAccountFound(true);
              }
              setOtpSent(false);
              setOtp("");
            } else {
              // An existing account can finish a role-independent journey.
              // The default destination and role-based pages still go through setup.
              const [destination] = redirectTo.split("?", 1);
              const canContinue =
                isPublicRoute(destination) ||
                isRoleIndependentAccountRoute(destination) ||
                isCustomerServicesView(redirectTo) ||
                destination === "/saved";
              const signupUrl =
                redirectTo !== "/dashboard"
                  ? `/signup?redirectTo=${encodeURIComponent(redirectTo)}`
                  : "/signup";
              trackGrowth(
                "onboarding",
                rolesError ? "signin_unavailable" : "signin_success",
              );
              router.push(canContinue ? redirectTo : signupUrl);
            }
          } else {
            // Has roles - go to intended destination
            trackGrowth("onboarding", "signin_success");
            router.push(redirectTo);
          }
        } else {
          trackGrowth("onboarding", "signin_unavailable");
          setFailure({
            issue: "code",
            message: "Verification failed. Please try again.",
          });
        }
      });
    } catch {
      trackGrowth("onboarding", "signin_unavailable");
      setFailure({
        issue: "code",
        message: "Verification failed. Please try again.",
      });
    } finally {
      setIsLoading(false);
    }
  };

  const handleResendOtp = async () => {
    if (isLoading) return;
    trackGrowth("onboarding", "signin_submit");
    setCodeStatus("");
    setFailure(null);
    setIsLoading(true);

    const cleanedPhone = phoneNumber.replace(/\D/g, "");
    const fullPhone = `+254${cleanedPhone}`;

    try {
      const { error } = await supabase.auth.signInWithOtp({
        phone: fullPhone,
        options: { shouldCreateUser: false },
      });

      if (error) {
        trackAuthFailure("signin", error);
        setFailure(smsFailure(error.status));
      } else {
        trackGrowth("onboarding", "signin_code_sent");
        setOtp("");
        setCodeStatus("We sent a new code.");
      }
    } catch {
      trackGrowth("onboarding", "signin_unavailable");
      setFailure(smsFailure());
    } finally {
      setIsLoading(false);
    }
  };

  const signupHref =
    redirectTo === "/dashboard"
      ? "/signup"
      : `/signup?redirectTo=${encodeURIComponent(redirectTo)}`;
  const helpIssue =
    failure?.issue ??
    (otpSent ? "phone" : noAccountFound ? "lost-phone" : null);
  const helpParams = new URLSearchParams();
  if (helpIssue) helpParams.set("issue", helpIssue);
  if (redirectTo !== "/dashboard") helpParams.set("redirectTo", redirectTo);
  const helpQuery = helpParams.toString();
  const helpHref = helpQuery ? `/help/sign-in?${helpQuery}` : "/help/sign-in";
  const changeNumber = () => {
    setRestorePhoneFocus(true);
    setOtpSent(false);
    setOtp("");
    setCodeStatus("");
    setFailure(null);
  };

  return (
    <AuthPanel mode="login" claimingTeam={claimingTeam}>
      <section
        key={noAccountFound ? "no-account" : otpSent ? "code" : "login"}
        className={styles.screen}
      >
        {noAccountFound ? (
          <>
            <AuthHeading title="No account found">
              Create an account with this number or try another.
            </AuthHeading>
            <div className={styles.form}>
              <Link href={signupHref} className={styles.primary}>
                Create an account
              </Link>
              <button
                type="button"
                className={styles.secondary}
                onClick={() => {
                  setNoAccountFound(false);
                  setPhoneNumber("");
                  setTouched(false);
                  setRestorePhoneFocus(true);
                }}
              >
                Try another number
              </button>
            </div>
          </>
        ) : otpSent ? (
          <>
            <AuthHeading title="Check your phone">
              Enter the 6-digit code sent to <strong>+254 {phoneNumber}</strong>
              .
            </AuthHeading>
            {failure && (
              <AuthError
                id={failure.issue === "code" ? "verification-error" : undefined}
              >
                {failure.message}
              </AuthError>
            )}
            <AuthCode
              code={otp}
              busy={isLoading}
              verifyLabel="Verify and log in"
              status={codeStatus}
              invalid={failure?.issue === "code"}
              onCode={(value) => {
                setOtp(value);
                setFailure(null);
              }}
              onChangeNumber={changeNumber}
              onResend={handleResendOtp}
              onSubmit={handleVerifyOtp}
            />
          </>
        ) : (
          <>
            <AuthHeading
              title={claimingTeam ? "Log in to join your property team" : "Welcome back"}
            >
              {claimingTeam
                ? "Use the mobile number on your invitation."
                : "Log in with Google or a code sent to your phone."}
            </AuthHeading>
            {failure && <AuthError>{failure.message}</AuthError>}
            <AuthMethods
              phone={phoneNumber}
              phoneError={phoneError}
              busy={isLoading}
              restoreFocus={restorePhoneFocus}
              onGoogle={claimingTeam ? undefined : handleGoogleLogin}
              onChange={handlePhoneChange}
              onBlur={() => phoneNumber && setTouched(true)}
              onSubmit={handlePhoneSubmit}
            />
          </>
        )}
        <footer className={styles.switchPrompt}>
          {!otpSent && !noAccountFound && (
            <p>
              New to MitaSafi? <Link href={signupHref}>Create an account</Link>
            </p>
          )}
          <p>
            <Link href={helpHref}>Get help signing in</Link>
          </p>
        </footer>
      </section>
    </AuthPanel>
  );
}
