/** Landlord controls and the stored preferences the current workflows honour. */

export type ToggleKey =
  | "tenant_maintenance_access"
  | "application_screening"
  | "accept_partial_payment"
  | "accept_future_payments"
  | "lease_messaging_enabled"
  | "require_renters_insurance"
  | "enable_staff_access";

export interface ToggleSpec {
  key: ToggleKey;
  label: string;
  description: string;
  /** True when a current workflow applies this preference. */
  inForce: boolean;
  /** How the live feature behaves independently of this preference. */
  notYet?: string;
}

export const GENERAL_TOGGLES: ToggleSpec[] = [
  {
    key: "application_screening",
    label: "Listing applications",
    description:
      "Prospective tenants can apply to your active listings and you review them under Applications.",
    inForce: true,
  },
  {
    key: "enable_staff_access",
    label: "Caretakers and staff",
    description:
      "Invite, edit and restore team members in Users. Pause or remove existing team members any time.",
    inForce: true,
  },
  {
    key: "tenant_maintenance_access",
    label: "Tenant repair requests",
    description: "Manage whether tenants can report repairs from My Home.",
    inForce: false,
    notYet:
      "Tenants with a linked account can already report repairs from My Home. This preference does not control access.",
  },
  {
    key: "accept_partial_payment",
    label: "Accept partial payments",
    description:
      "Let tenants pay part of an automatically issued rent bill through M-Pesa.",
    inForce: true,
  },
  {
    key: "accept_future_payments",
    label: "Accept payments in advance",
    description:
      "A tenant with nothing outstanding may pay future invoices early.",
    inForce: false,
    notYet:
      "Saved, but not in effect: there is no advance-payment path in MitaSafi yet.",
  },
  {
    key: "lease_messaging_enabled",
    label: "Resident messages",
    description:
      "Exchange in-app messages with linked residents on current leases. Turning this off pauses new messages for both sides.",
    inForce: true,
  },
  {
    key: "require_renters_insurance",
    label: "Require renter's insurance",
    description: "Ask tenants to provide proof of a policy when you add them.",
    inForce: false,
    notYet:
      "Saved, but not in effect: there is nowhere to record a policy yet.",
  },
];

// ---------------------------------------------------------------------------
// Notifications
// ---------------------------------------------------------------------------

export interface NotifySpec {
  key: string;
  label: string;
  inForce: boolean;
  description?: string;
  /** A numeric companion field, e.g. "within N days". */
  numberKey?: string;
  numberSuffix?: string;
  min?: number;
  max?: number;
}

export interface NotifyGroup {
  title: string;
  items: NotifySpec[];
}

export const LEGACY_OVERDUE_SUMMARY_KEYS = [
  "notify_overdue_summary",
  "overdue_summary_day_1",
  "overdue_summary_day_2",
] as const;

/** Landlord email choices, including keys reserved for future events. */
export const LANDLORD_NOTIFICATIONS: NotifyGroup[] = [
  {
    title: "Leases",
    items: [
      {
        key: "notify_all_tenants_signed",
        label: "All tenants have signed a document",
        inForce: false,
      },
      {
        key: "notify_any_tenant_signs",
        label: "Any tenant signs a document",
        inForce: false,
      },
      {
        key: "notify_lease_expiring",
        label: "Lease expiry reminder",
        description: "Email you before an active lease ends.",
        inForce: true,
        numberKey: "lease_expiry_notice_days",
        numberSuffix: "days ahead",
        min: 1,
        max: 365,
      },
    ],
  },
  {
    title: "Rent and invoices",
    items: [
      {
        key: "notify_payment_made",
        label: "A tenant makes a payment",
        inForce: false,
      },
      {
        key: "notify_payment_failed",
        label: "A payment fails or is rejected",
        inForce: false,
      },
      {
        key: "notify_payment_resubmitted",
        label: "A tenant retries a failed payment",
        inForce: false,
      },
      {
        key: "notify_overdue_summary",
        label: "Overdue rent summary",
        description:
          "Email you a summary of overdue rent before automatic billing starts.",
        inForce: true,
        numberKey: "overdue_summary_day_1",
        numberSuffix: "of the month",
        min: 1,
        max: 28,
      },
      {
        key: "notify_refund_debited",
        label: "Your account is debited for a refund",
        inForce: false,
      },
      {
        key: "notify_refund_received",
        label: "A tenant receives their refund",
        inForce: false,
      },
      {
        key: "notify_funds_disbursed",
        label: "Funds are disbursed to you",
        inForce: false,
      },
    ],
  },
  {
    title: "Maintenance",
    items: [
      {
        key: "notify_maintenance_submitted",
        label: "New repair request",
        description: "Email you when a tenant reports a repair from My Home.",
        inForce: true,
      },
      {
        key: "notify_maintenance_resolved",
        label: "A request is marked resolved",
        inForce: false,
      },
      {
        key: "notify_maintenance_reopened",
        label: "A request is re-opened",
        inForce: false,
      },
      {
        key: "notify_maintenance_updated",
        label: "Someone updates a request",
        inForce: false,
      },
      {
        key: "notify_maintenance_comment",
        label: "Someone comments on a request",
        inForce: false,
      },
    ],
  },
  {
    title: "Applications",
    items: [
      {
        key: "notify_application_submitted",
        label: "New rental application",
        description: "Email you when someone applies to one of your listings.",
        inForce: true,
      },
    ],
  },
  {
    title: "Renter's insurance",
    items: [
      {
        key: "notify_insurance_provided_requested",
        label: "A tenant provides a policy you asked for",
        inForce: false,
      },
      {
        key: "notify_insurance_provided_unrequested",
        label: "A tenant provides a policy you did not ask for",
        inForce: false,
      },
    ],
  },
];

/** Reminders for tenants, subject to eligibility and channel availability. */
export const TENANT_NOTIFICATIONS: NotifyGroup[] = [
  {
    title: "Tenant reminders",
    items: [
      {
        key: "tenant_notify_invoice_due_day",
        label: "Rent due today",
        inForce: true,
      },
      {
        key: "tenant_notify_invoice_late",
        label: "Overdue rent",
        inForce: true,
      },
      {
        key: "tenant_notify_invoice_due_soon",
        label: "Rent due soon",
        inForce: true,
        numberKey: "tenant_invoice_due_notice_days",
        numberSuffix: "days ahead",
        min: 1,
        max: 30,
      },
      {
        key: "tenant_notify_lease_expiring",
        label: "Lease expiry reminder",
        description: "Email the tenant before an active lease ends.",
        inForce: true,
        numberKey: "tenant_lease_expiry_notice_days",
        numberSuffix: "days ahead",
        min: 1,
        max: 365,
      },
    ],
  },
];

export const NOTIFICATION_DELIVERY_NOTE =
  "For automatic rent bills, reminders follow each tenant’s delivery preferences and available contact options.";

// ---------------------------------------------------------------------------
// Staff
// ---------------------------------------------------------------------------

export const STAFF_ROLES = [
  {
    value: "caretaker",
    label: "Caretaker",
    blurb: "Day-to-day care of specific blocks. Sees maintenance, not money.",
  },
  {
    value: "manager",
    label: "Manager",
    blurb: "Runs blocks on your behalf. Can be given tenant visibility.",
  },
  {
    value: "accountant",
    label: "Bookkeeper",
    blurb: "Keeps the books. Can be given payment recording.",
  },
] as const;

export const STAFF_PERMISSIONS = [
  {
    key: "can_manage_maintenance",
    label: "Handle maintenance",
    blurb: "See and update maintenance for their blocks.",
    inForce: true,
  },
  {
    key: "can_view_tenants",
    label: "See tenants",
    blurb: "Names and contact details of tenants in their blocks.",
    inForce: false,
    notYet:
      "Recorded, but not yet granted: tenant records stay landlord-only until this is wired deliberately.",
  },
] as const;

export const LATE_FEE_TYPES = [
  { value: "percentage", label: "Percentage of the amount owed" },
  { value: "fixed", label: "A fixed amount" },
  { value: "daily", label: "A fixed amount per day late" },
] as const;

export const FEE_PAYERS = [
  { value: "tenant", label: "Tenant pays" },
  { value: "landlord", label: "I pay" },
] as const;

// ---------------------------------------------------------------------------
// Access levels
// ---------------------------------------------------------------------------

export type AccessLevel = "all" | "view" | "limited" | "none";

export interface AccessModule {
  key: string;
  label: string;
  blurb: string;
  /** True when RLS actually acts on this level today. */
  enforced: boolean;
  /** The module has staff update policies as well as read policies. */
  canUpdate?: boolean;
}

export const ACCESS_MODULES: AccessModule[] = [
  {
    key: "access_property",
    label: "Properties",
    blurb: "Other permissions can also allow viewing assigned buildings and units.",
    enforced: true,
    canUpdate: true,
  },
  {
    key: "access_maintenance",
    label: "Maintenance",
    blurb: "Requests and their costs for assigned properties.",
    enforced: true,
    canUpdate: true,
  },
  {
    key: "access_lease",
    label: "Leases",
    blurb: "Agreements on their blocks.",
    enforced: true,
    canUpdate: true,
  },
  {
    key: "access_tenant",
    label: "Tenants",
    blurb: "Tenant records and private notes across the portfolio.",
    enforced: true,
  },
  {
    key: "access_invoice",
    label: "Invoices and payments",
    blurb: "Payment records for leases they can see.",
    enforced: true,
  },
  {
    key: "access_listing",
    label: "Listings",
    blurb: "Vacancies advertised for their blocks.",
    enforced: true,
  },
  {
    key: "access_application",
    label: "Applications",
    blurb: "Applications for listings the person can see.",
    enforced: true,
  },
  {
    key: "access_expense",
    label: "Expenses",
    blurb: "Maintenance spend.",
    enforced: false,
  },
  {
    key: "access_report",
    label: "Reports",
    blurb: "Portfolio reporting.",
    enforced: false,
  },
  {
    key: "access_messaging",
    label: "Messaging",
    blurb: "Talking to tenants.",
    enforced: false,
  },
  {
    key: "access_bank",
    label: "Payout details",
    blurb:
      "Rent destinations for their properties, including portfolio-wide methods.",
    // Enforced from 20260358000000: landlord_payout_methods exists, and this
    // level is the policy that governs reading it. It was "recorded only"
    // while there was no bank data to govern.
    enforced: true,
  },
  {
    key: "access_settings",
    label: "Settings",
    blurb: "Your account settings.",
    enforced: false,
  },
];

export const STAFF_ACCESS_MODULES = ACCESS_MODULES.filter((module) => module.enforced);

export const ACCESS_CHOICES: {
  value: AccessLevel;
  label: string;
  blurb: string;
}[] = [
  { value: "all", label: "View and edit", blurb: "Read and update assigned records." },
  { value: "view", label: "View only", blurb: "Read assigned records." },
  { value: "none", label: "None", blurb: "No access to this module." },
];

export function choicesFor(m: AccessModule) {
  if (!m.enforced) return [];
  return ACCESS_CHOICES.filter((c) => c.value !== "all" || m.canUpdate);
}

/** Older rows can have all on modules whose policies only grant reads. */
export function effectiveStaffLevel(m: AccessModule, level?: string): AccessLevel {
  if (!m.enforced) return "none";
  if (level === "all" && m.canUpdate) return "all";
  return level === "all" || level === "view" ? "view" : "none";
}

export function staffLevelLabel(m: AccessModule, level?: string) {
  return ACCESS_CHOICES.find((choice) => choice.value === effectiveStaffLevel(m, level))?.label ?? "None";
}

export type RolePreset = {
  value: string;
  label: string;
  blurb: string;
  /** null for Custom: the landlord sets every level themselves. */
  levels: Record<string, AccessLevel> | null;
  allProperties?: boolean;
};

const none = (
  over: Record<string, AccessLevel>,
): Record<string, AccessLevel> => {
  const base: Record<string, AccessLevel> = {};
  for (const m of STAFF_ACCESS_MODULES) base[m.key] = "none";
  return { ...base, ...over };
};

/**
 * Tenant records require a portfolio-wide assignment.
 */
export const ROLE_PRESETS: RolePreset[] = [
  {
    value: "manager",
    label: "Property Manager",
    blurb: "Updates properties, repairs and leases, and views rental and payment records.",
    allProperties: true,
    levels: none({
      access_property: "all",
      access_maintenance: "all",
      access_lease: "all",
      access_tenant: "view",
      access_invoice: "view",
      access_listing: "view",
      access_application: "view",
    }),
  },
  {
    value: "lease_manager",
    label: "Lease Manager",
    blurb: "Updates leases and views listings, applications and tenant records.",
    allProperties: true,
    levels: none({
      access_property: "view",
      access_lease: "all",
      access_tenant: "view",
      access_listing: "view",
      access_application: "view",
    }),
  },
  {
    value: "caretaker",
    label: "Maintenance Staff",
    blurb: "Views and updates maintenance for their assigned properties.",
    levels: none({ access_maintenance: "all" }),
  },
  {
    value: "owner",
    label: "Property Owner",
    blurb: "Views portfolio records with no editing permissions.",
    allProperties: true,
    levels: none({
      access_property: "view",
      access_maintenance: "view",
      access_lease: "view",
      access_tenant: "view",
      access_invoice: "view",
      access_listing: "view",
      access_application: "view",
    }),
  },
  {
    value: "accountant",
    label: "Bookkeeper",
    blurb: "Views recorded payments, leases and tenant records.",
    allProperties: true,
    levels: none({
      access_lease: "view",
      access_invoice: "view",
      access_tenant: "view",
    }),
  },
  {
    value: "custom",
    label: "Custom",
    blurb: "Set each one yourself.",
    levels: null,
  },
];

/** The warnings a chosen combination earns, computed not hard-coded. */
export function accessWarnings(
  levels: Record<string, string>,
  allProperties: boolean,
): string[] {
  const out: string[] = [];
  const on = (k: string) => levels[k] === "all" || levels[k] === "view";

  if (on("access_tenant") && !allProperties) {
    out.push(
      "Tenant records require an all-properties assignment.",
    );
  }
  if (on("access_invoice") && !on("access_lease")) {
    out.push(
      "Invoices and payments require at least View only for Leases.",
    );
  }
  if (!STAFF_ACCESS_MODULES.some((module) => on(module.key))) {
    out.push("This user has no team permissions selected.");
  }
  return out;
}

/** Innago's two-state maintenance scope, now an explicit mode. */
export const CATEGORY_MODES = [
  { value: "all", label: "All categories" },
  { value: "specific", label: "Specific categories" },
] as const;

export const MAINTENANCE_CATEGORIES = [
  "plumbing",
  "electrical",
  "appliances",
  "structural",
  "pest_control",
  "cleaning",
  "other",
] as const;

export const LATE_FEE_APPLIES_TO = [
  { value: "all_line_items", label: "All line items on rental invoices" },
  { value: "rent_only", label: "Rent only" },
] as const;

/** The one-line summary Innago prints above each rule. */
export function describeLateFeeRule(r: {
  fee_type: string;
  amount: number | null;
  percentage: number | null;
  grace_period_days: number;
}): string {
  const charge =
    r.fee_type === "percentage"
      ? `${r.percentage ?? 0}% of the total amount`
      : r.fee_type === "daily"
        ? `KES ${(r.amount ?? 0).toLocaleString()} per day late`
        : `KES ${(r.amount ?? 0).toLocaleString()}`;
  const grace =
    r.grace_period_days === 0
      ? "no grace period"
      : `a grace period of ${r.grace_period_days} day${r.grace_period_days === 1 ? "" : "s"}`;
  return `${charge} with ${grace}.`;
}
