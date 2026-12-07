"use client";

import { useEffect, useRef } from "react";
import { trackGrowth } from "@/lib/analytics/use-growth";

type OnboardingView =
  | "signin_view"
  | "signup_view"
  | "provider_type_view"
  | "provider_type_unavailable";

export function useOnboardingView(bucket: OnboardingView) {
  const viewed = useRef(false);
  useEffect(() => {
    if (viewed.current) return;
    viewed.current = true;
    trackGrowth("onboarding", bucket);
  }, [bucket]);
}

export function ProviderSetupUnavailable() {
  useOnboardingView("provider_type_unavailable");
  return null;
}

export function trackAuthFailure(
  stage: "signin" | "signup",
  error: { status?: number },
) {
  const rejected =
    error.status === 400 ||
    error.status === 401 ||
    error.status === 403 ||
    error.status === 422;
  trackGrowth(
    "onboarding",
    rejected ? `${stage}_validation_failed` : `${stage}_unavailable`,
  );
}
