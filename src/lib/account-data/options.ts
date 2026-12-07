export const accountDataPath = "/dashboard/account-data";
export const accountDataEndpoint = "/api/account/data-export";

export const accountDataSections = [
  "account",
  "customer",
  "provider",
  "landlord",
] as const;
export type AccountDataSection = (typeof accountDataSections)[number];

export const accountDataLabels = {
  account: {
    title: "Profile and settings",
    detail: "Your contact details, preferences, and account activity.",
  },
  customer: {
    title: "Rentals and bookings",
    detail:
      "Saved places and providers, rental activity, bookings, and payments.",
  },
  provider: {
    title: "Service business",
    detail: "Your services, availability, jobs, quotes, earnings, and payouts.",
  },
  landlord: {
    title: "Property management",
    detail:
      "Your property setup, listings, leases, rent payments, and maintenance costs.",
  },
} satisfies Record<AccountDataSection, { title: string; detail: string }>;

const settingsPaths = {
  customer: "/dashboard/settings",
  provider: "/dashboard/provider/settings",
  landlord: "/dashboard/landlord/settings",
};

export function accountDataHref(from: keyof typeof settingsPaths) {
  return from === "customer"
    ? accountDataPath
    : `${accountDataPath}?from=${from}`;
}

export function accountDataSource(from: unknown) {
  return from === "provider" || from === "landlord" ? from : "customer";
}

export function accountDataBack(from: unknown) {
  return settingsPaths[accountDataSource(from)];
}

export function localExportDate(now: Date) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Nairobi",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}
