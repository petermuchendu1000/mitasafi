import { accountDataPath } from "@/lib/account-data/options";

export const providerComparisonFlag = {
  key: "provider_comparison",
  name: "Provider comparison",
  description:
    "Lets people shortlist service providers and compare them side by side on the service browse page.",
  href: "/services/browse",
  surface: "Services browse",
  mode: "rollout",
  defaultEnabled: true,
  defaultPercentage: 100,
  affectedPaths: ["/services/browse"],
} as const;

export const accountDataExportFlag = {
  key: "account_data_export",
  name: "Account data",
  description: "Controls access to the Account data page and JSON download.",
  href: accountDataPath,
  surface: "Account settings",
  mode: "switch",
  defaultEnabled: false,
  defaultPercentage: 100,
  affectedPaths: [
    accountDataPath,
    "/dashboard/settings",
    "/dashboard/provider/settings",
    "/dashboard/landlord/settings",
  ],
} as const;

export const featureFlags = [
  providerComparisonFlag,
  accountDataExportFlag,
] as const;
export type FeatureFlagDefinition = (typeof featureFlags)[number];
export type FeatureFlagKey = FeatureFlagDefinition["key"];

export function getFeatureFlagDefinition(key: string) {
  return featureFlags.find((definition) => definition.key === key);
}

type FeatureFlagSettingsRow = {
  is_enabled: boolean | null;
  rollout_percentage: number | null;
};

export function featureFlagSettings(
  definition: FeatureFlagDefinition,
  row?: FeatureFlagSettingsRow | null,
) {
  const percentage = row?.rollout_percentage;
  return {
    isEnabled:
      definition.mode === "switch"
        ? row?.is_enabled === true &&
          percentage === definition.defaultPercentage
        : (row?.is_enabled ?? definition.defaultEnabled),
    rolloutPercentage:
      definition.mode === "rollout" &&
      typeof percentage === "number" &&
      Number.isInteger(percentage) &&
      percentage >= 0 &&
      percentage <= 100
        ? percentage
        : definition.defaultPercentage,
  };
}

export function providerComparisonSettings(
  row?: FeatureFlagSettingsRow | null,
) {
  return featureFlagSettings(providerComparisonFlag, row);
}
