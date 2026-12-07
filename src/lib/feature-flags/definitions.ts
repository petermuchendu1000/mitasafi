export const providerComparisonFlag = {
  key: "provider_comparison",
  name: "Provider comparison",
  description:
    "Lets people shortlist service providers and compare them side by side on the service browse page.",
  href: "/services/browse",
  defaultEnabled: true,
  defaultPercentage: 100,
} as const;

export function providerComparisonSettings(
  row?: {
    is_enabled: boolean | null;
    rollout_percentage: number | null;
  } | null,
) {
  const percentage = row?.rollout_percentage;
  return {
    isEnabled: row?.is_enabled ?? providerComparisonFlag.defaultEnabled,
    rolloutPercentage:
      typeof percentage === "number" &&
      Number.isInteger(percentage) &&
      percentage >= 0 &&
      percentage <= 100
        ? percentage
        : providerComparisonFlag.defaultPercentage,
  };
}
