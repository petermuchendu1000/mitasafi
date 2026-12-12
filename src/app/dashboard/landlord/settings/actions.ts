"use server";

/**
 * Landlord settings writes.
 *
 * A "use server" directive publishes EVERY export of this module as a callable
 * HTTP endpoint, so each one authenticates before touching anything, and the
 * set of exports is kept to the three things this page can actually change.
 *
 * WHAT NO EXPORT HERE CAN DO, BY CONSTRUCTION
 *   Change `primary_role`, `is_verified` or `verification_level`. None of them
 *   appears in any update below, and the database refuses the last two to
 *   client roles outright. `primary_role` is derived by trigger, so even a
 *   forged write is overwritten from user_roles before the row lands.
 *   Change the sign-in email. Nothing here touches `profiles.email`, because
 *   writing it would split the address shown from the address you log in with.
 */

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getCachedRoles, getCachedUser } from "@/lib/cache/queries";
import { hasRole } from "@/lib/identity/roles";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { submitAccountErasureRequest } from "@/lib/erasure/request";
import { legacyOverdueSummaryStatus } from "@/lib/landlord/rent-status";
import {
  validateProfileDraft,
  sanitisePreferences,
  sanitiseActiveLandlordSettingsPatch,
  type NotificationPreferences,
} from "@/lib/landlord/settings";
import {
  effectiveStaffLevel,
  LEGACY_OVERDUE_SUMMARY_KEYS,
  ROLE_PRESETS,
  STAFF_ACCESS_MODULES,
} from "@/lib/landlord/settings-schema";
import { normaliseKenyanPhone } from "@/lib/landlord/tenancy-form";

export interface SaveResult {
  success: boolean;
  error?: string;
  /** Validation issues keyed by form field. */
  fieldErrors?: Record<string, string | undefined>;
}

export async function updateLandlordProfile(
  fullName: string,
  phone: string,
): Promise<SaveResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { success: false, error: "You need to be signed in." };

  const checked = validateProfileDraft({ fullName, phone });
  if (!checked.ok) {
    return { success: false, fieldErrors: { ...checked.errors } };
  }

  // Exactly two columns. Named explicitly so nothing can be widened by
  // spreading a client-supplied object into the update.
  const { error } = await supabase
    .from("profiles")
    .update({
      full_name: checked.values.full_name,
      phone: checked.values.phone,
    })
    .eq("id", user.id);

  if (error) {
    console.error("[LandlordSettings] profile update failed:", error.message);
    return { success: false, error: "Could not save your details." };
  }

  revalidatePath("/dashboard/landlord/settings");
  return { success: true };
}

export async function updateLandlordNotifications(
  preferences: Partial<NotificationPreferences>,
): Promise<SaveResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { success: false, error: "You need to be signed in." };

  const clean = sanitisePreferences(
    preferences as unknown as Record<string, unknown>,
  );
  if (!clean) {
    return { success: false, error: "Nothing to change." };
  }

  const { error } = await supabase
    .from("user_preferences")
    .upsert({ user_id: user.id, ...clean }, { onConflict: "user_id" });

  if (error) {
    console.error("[LandlordSettings] preferences failed:", error.message);
    return { success: false, error: "Could not save that preference." };
  }

  revalidatePath("/dashboard/landlord/settings");
  return { success: true };
}

export async function requestLandlordAccountDeletion(
  confirmation: string,
): Promise<SaveResult> {
  return submitAccountErasureRequest(confirmation);
}

// ===========================================================================
// landlord_settings
// ===========================================================================

/**
 * Upsert the landlord's settings row.
 *
 * Validate the active preferences, then write only the supplied values.
 * The account keeps its saved preferences for dormant workflows.
 */
export async function saveLandlordSettings(
  patch: Record<string, unknown>,
): Promise<SaveResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { success: false, error: "You need to be signed in." };

  const clean = sanitiseActiveLandlordSettingsPatch(patch);
  if (!clean) return { success: false, error: "Nothing to change." };

  if (LEGACY_OVERDUE_SUMMARY_KEYS.some((key) => key in clean)) {
    const { data: billing, error: billingError } = await supabase
      .from("landlord_rent_billing")
      .select("starts_on")
      .eq("landlord_id", user.id)
      .maybeSingle();
    const status = legacyOverdueSummaryStatus(
      billing?.starts_on ?? null,
      Boolean(billingError),
    );
    if (status === "billing_started") {
      return {
        success: false,
        error: "Automatic rent billing has started. Open Rent overview to review overdue balances.",
      };
    }
    if (status === "unavailable") {
      return {
        success: false,
        error: "Could not check automatic rent billing. Try again to change the overdue summary.",
      };
    }
  }

  const { error } = await supabase
    .from("landlord_settings")
    .upsert({ landlord_id: user.id, ...clean }, { onConflict: "landlord_id" });

  if (error) {
    console.error("[LandlordSettings] save failed:", error.code, error.message);
    if (error.code === "23514") {
      return { success: false, error: "Those values are not a usable policy." };
    }
    return { success: false, error: "Could not save that." };
  }

  revalidatePath("/dashboard/landlord/settings");
  if ("enable_staff_access" in clean) {
    revalidatePath("/dashboard/landlord/users");
  }
  return { success: true };
}

// ===========================================================================
// Caretakers and staff
// ===========================================================================

export interface StaffInput {
  firstName: string;
  lastName: string;
  phone: string;
  email: string;
  staffRole: string;
  buildingIds: string[];
  allProperties: boolean;
  /** One level per module, keyed by column name. Whitelisted below. */
  levels: Record<string, string>;
  categoryMode: "all" | "specific";
  maintenanceCategories: string[];
}

const STAFF_ROLE_VALUES = new Set(ROLE_PRESETS.map((r) => r.value));
const usersPath = "/dashboard/landlord/users";
const staffIdSchema = z.string().uuid();
const staffInputSchema = z.object({
  firstName: z.string(),
  lastName: z.string(),
  phone: z.string(),
  email: z.string(),
  staffRole: z.string(),
  buildingIds: z.array(staffIdSchema),
  allProperties: z.boolean(),
  levels: z.record(z.string(), z.string()),
  categoryMode: z.enum(["all", "specific"]),
  maintenanceCategories: z.array(z.string()),
});

type StaffWriteResult = SaveResult & { access?: "linked" | "pending" | "paused" };

async function activeTeamLandlord() {
  const [session, roles] = await Promise.all([getCachedUser(), getCachedRoles()]);
  return !session.error && !roles.error && hasRole(roles.roles, "landlord")
    ? session.user?.id
    : null;
}

const teamSessionError = {
  success: false,
  error: "An active landlord account is required to manage users.",
};
const missingStaff = {
  success: false,
  error: "This team record is no longer available. Refresh Users and try again.",
};

async function teamSetupError(
  supabase: Awaited<ReturnType<typeof createClient>>,
  landlordId: string,
) {
  const { data, error } = await supabase
    .from("landlord_settings")
    .select("enable_staff_access")
    .eq("landlord_id", landlordId)
    .maybeSingle();
  if (error) return "Could not check team setup. Try again.";
  return data?.enable_staff_access
    ? null
    : "Turn on Caretakers and staff in Settings to add, edit or restore team members.";
}

function staffOutcome(row: { user_id: string | null; status: string }): StaffWriteResult {
  revalidatePath(usersPath);
  return {
    success: true,
    access: row.status === "suspended" ? "paused" : row.user_id && row.status === "active" ? "linked" : "pending",
  };
}

export async function saveStaffMember(
  staffId: string | null,
  submitted: StaffInput,
): Promise<StaffWriteResult> {
  const landlordId = await activeTeamLandlord();
  if (!landlordId) return teamSessionError;
  const parsed = staffInputSchema.safeParse(submitted);
  if (!parsed.success || (staffId !== null && !staffIdSchema.safeParse(staffId).success)) {
    return { success: false, error: "Check the team record and try again." };
  }
  const input = parsed.data;
  const firstName = input.firstName.trim().replace(/\s+/g, " ");
  const lastName = input.lastName.trim().replace(/\s+/g, " ");
  const email = input.email.trim();
  const phone = normaliseKenyanPhone(input.phone.trim());
  const fieldErrors: Record<string, string> = {};
  if (!firstName) fieldErrors.firstName = "Enter a first name.";
  if (!lastName) fieldErrors.lastName = "Enter a last name.";
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) fieldErrors.email = "Enter a valid contact email.";
  if (!phone) fieldErrors.phone = "Enter a Kenyan mobile number, like 0712345678.";
  if (!STAFF_ROLE_VALUES.has(input.staffRole)) fieldErrors.staffRole = "Choose a role.";
  if (Object.keys(fieldErrors).length || !phone) {
    return { success: false, fieldErrors };
  }

  const levels: Record<string, string> = {};
  for (const m of STAFF_ACCESS_MODULES) {
    const v = input.levels[m.key];
    if (v === "all" || v === "view" || v === "none") levels[m.key] = effectiveStaffLevel(m, v);
  }

  const row = {
    first_name: firstName,
    last_name: lastName,
    // Sent so the generated Insert type is satisfied; the trigger recomputes
    // it from the two parts, so this value can never drift from them.
    full_name: `${firstName} ${lastName}`,
    phone,
    email,
    staff_role: input.staffRole,
    // The trigger refuses any building this landlord does not own, so a
    // forged id fails at the database rather than being filtered here and
    // quietly dropped.
    building_ids: input.allProperties ? [] : input.buildingIds,
    all_properties: input.allProperties,
    maintenance_category_mode: input.categoryMode,
    maintenance_categories: input.maintenanceCategories,
    ...levels,
  };

  const supabase = await createClient();
  const setupError = await teamSetupError(supabase, landlordId);
  if (setupError) return { success: false, error: setupError };

  const query = staffId
    ? supabase
        .from("property_staff")
        .update(row)
        .eq("id", staffId)
        .eq("landlord_id", landlordId)
    : supabase.from("property_staff").insert({ ...row, landlord_id: landlordId });
  const { data, error } = await query.select("user_id, status").maybeSingle();

  if (error) {
    console.error("[LandlordStaff] save failed:", error.code);
    if (error.code === "28000") {
      return { success: false, error: "That building is not one of yours." };
    }
    if (error.code === "23514") {
      return { success: false, error: "Those details are not valid." };
    }
    if (error.code === "23505") {
      return {
        success: false,
        error: "You already have someone on that number.",
      };
    }
    return { success: false, error: "Could not save that person." };
  }

  return data ? staffOutcome(data) : missingStaff;
}

export async function setStaffStatus(
  staffId: string,
  status: "active" | "suspended",
): Promise<StaffWriteResult> {
  const landlordId = await activeTeamLandlord();
  if (!landlordId) return teamSessionError;
  if (!staffIdSchema.safeParse(staffId).success || !["active", "suspended"].includes(status)) {
    return missingStaff;
  }
  const supabase = await createClient();
  if (status === "active") {
    const setupError = await teamSetupError(supabase, landlordId);
    if (setupError) return { success: false, error: setupError };
  }

  const { data, error } = await supabase
    .from("property_staff")
    .update({ status })
    .eq("id", staffId)
    .eq("landlord_id", landlordId)
    .select("user_id, status")
    .maybeSingle();

  if (error) {
    console.error("[LandlordStaff] status failed:", error.code);
    return { success: false, error: "Could not change this team member’s access." };
  }
  return data ? staffOutcome(data) : missingStaff;
}

export async function removeStaffMember(staffId: string): Promise<SaveResult> {
  const landlordId = await activeTeamLandlord();
  if (!landlordId) return teamSessionError;
  if (!staffIdSchema.safeParse(staffId).success) return missingStaff;
  const supabase = await createClient();

  const { data, error } = await supabase
    .from("property_staff")
    .delete()
    .eq("id", staffId)
    .eq("landlord_id", landlordId)
    .select("id")
    .maybeSingle();

  if (error) {
    console.error("[LandlordStaff] remove failed:", error.code);
    return { success: false, error: "Could not remove that person." };
  }
  if (!data) return missingStaff;
  revalidatePath(usersPath);
  return { success: true };
}

type StaffInviteResult =
  | { status: "issued"; code: string; expiresAt: string }
  | { status: "revoked" }
  | { status: "error"; error: string };

const staffInviteResultSchema = z.object({ status: z.string() });
const staffInviteExpirySchema = z.string().datetime({ offset: true });
const staffInviteChangeSchema = z.discriminatedUnion("operation", [
  z.object({ operation: z.literal("issue"), expectedExpiresAt: staffInviteExpirySchema.nullable() }),
  z.object({ operation: z.literal("revoke"), expectedExpiresAt: staffInviteExpirySchema }),
]);
const issuedStaffInviteSchema = z.object({
  status: z.literal("issued"),
  code: z.string().regex(/^[0-9A-F]{32}$/),
  expires_at: staffInviteExpirySchema,
});
const inviteRetry: StaffInviteResult = {
  status: "error",
  error: "Couldn’t confirm the invite change. Refresh Users and check its status.",
};

export async function manageStaffInvite(
  staffId: string,
  operation: "issue" | "revoke",
  expectedExpiresAt: string | null,
): Promise<StaffInviteResult> {
  const request = staffInviteChangeSchema.safeParse({ operation, expectedExpiresAt });
  if (!staffIdSchema.safeParse(staffId).success || !request.success) {
    return inviteRetry;
  }
  const change = request.data;

  try {
    const landlordId = await activeTeamLandlord();
    if (!landlordId) return { status: "error", error: teamSessionError.error };

    const admin = createAdminClient();
    const args = { p_actor_id: landlordId, p_staff_id: staffId };
    const result =
      change.operation === "issue"
        ? await admin.rpc("issue_property_staff_invite", { ...args, p_expected_expires_at: change.expectedExpiresAt })
        : await admin.rpc("revoke_property_staff_invite", { ...args, p_expected_expires_at: change.expectedExpiresAt });
    if (result.error) return inviteRetry;
    const outcome = staffInviteResultSchema.safeParse(result.data).data?.status;
    if (outcome === "stale") {
      return { status: "error", error: "This invite changed. Refresh Users to see the current code status." };
    }

    if (change.operation === "issue") {
      const invite = issuedStaffInviteSchema.safeParse(result.data);
      if (invite.success) {
        revalidatePath(usersPath);
        return { status: "issued", code: invite.data.code, expiresAt: invite.data.expires_at };
      }
      if (outcome === "too_soon") {
        return { status: "error", error: "Wait a few seconds before creating another code." };
      }
    } else if (outcome === "revoked") {
      revalidatePath(usersPath);
      return { status: "revoked" };
    }
    return inviteRetry;
  } catch {
    return inviteRetry;
  }
}

// ===========================================================================
// Late fee rules
// ===========================================================================

export interface LateFeeRuleInput {
  id: string | null;
  enabled: boolean;
  feeType: string;
  amount: number | null;
  percentage: number | null;
  gracePeriodDays: number;
  appliesTo: string;
  allProperties: boolean;
  buildingIds: string[];
}

const FEE_TYPES = new Set(["fixed", "percentage", "daily"]);
const APPLIES_TO = new Set(["all_line_items", "rent_only"]);

export async function saveLateFeeRule(
  input: LateFeeRuleInput,
): Promise<SaveResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { success: false, error: "You need to be signed in." };

  if (!FEE_TYPES.has(input.feeType)) {
    return { success: false, error: "Pick how the fee is calculated." };
  }
  if (!APPLIES_TO.has(input.appliesTo)) {
    return { success: false, error: "Pick what the fee applies to." };
  }
  // The CHECK constraint refuses an inapplicable rule with an opaque 23514;
  // this turns it into a sentence against the right field.
  if (input.enabled) {
    if (input.feeType === "percentage" && input.percentage == null) {
      return { success: false, fieldErrors: { percentage: "Required" } };
    }
    if (input.feeType !== "percentage" && input.amount == null) {
      return { success: false, fieldErrors: { amount: "Required" } };
    }
  }

  const row = {
    enabled: input.enabled,
    fee_type: input.feeType,
    amount: input.amount,
    percentage: input.percentage,
    grace_period_days: input.gracePeriodDays,
    applies_to: input.appliesTo,
    all_properties: input.allProperties,
    // The trigger refuses any block this landlord does not own.
    building_ids: input.allProperties ? [] : input.buildingIds,
  };

  const { error } = input.id
    ? await supabase
        .from("late_fee_rules")
        .update(row)
        .eq("id", input.id)
        .eq("landlord_id", user.id)
    : await supabase
        .from("late_fee_rules")
        .insert({ ...row, landlord_id: user.id });

  if (error) {
    console.error("[LateFee] save failed:", error.code, error.message);
    if (error.code === "28000") {
      return { success: false, error: "That block is not one of yours." };
    }
    if (error.code === "23514") {
      return { success: false, error: "That is not a usable policy." };
    }
    return { success: false, error: "Could not save that rule." };
  }

  revalidatePath("/dashboard/landlord/settings");
  return { success: true };
}

export async function deleteLateFeeRule(id: string): Promise<SaveResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { success: false, error: "You need to be signed in." };

  const { error } = await supabase
    .from("late_fee_rules")
    .delete()
    .eq("id", id)
    .eq("landlord_id", user.id);

  if (error) {
    console.error("[LateFee] delete failed:", error.message);
    return { success: false, error: "Could not remove that rule." };
  }
  revalidatePath("/dashboard/landlord/settings");
  return { success: true };
}

// ===========================================================================
// Where the rent goes
// ===========================================================================
// MitaSafi never receives it. These rows say where the tenant should send it.

export interface PayoutInput {
  id: string | null;
  label: string;
  method: string;
  paybillNumber: string;
  tillNumber: string;
  mpesaPhone: string;
  accountReferenceMode: string;
  accountReference: string;
  bankName: string;
  bankAccountName: string;
  bankAccountNumber: string;
  bankBranch: string;
  instructions: string;
  isDefault: boolean;
  allProperties: boolean;
  buildingIds: string[];
}

const PAYOUT_METHOD_VALUES = new Set([
  "mpesa_paybill",
  "mpesa_till",
  "mpesa_send_money",
  "bank",
]);
const REF_MODES = new Set(["unit_number", "tenant_phone", "custom"]);

export async function savePayoutMethod(
  input: PayoutInput,
): Promise<SaveResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { success: false, error: "You need to be signed in." };

  if (!PAYOUT_METHOD_VALUES.has(input.method)) {
    return { success: false, error: "Pick how you collect rent." };
  }
  if (!REF_MODES.has(input.accountReferenceMode)) {
    return { success: false, error: "Pick what the tenant should reference." };
  }
  const label = input.label.trim();
  if (label === "") {
    return { success: false, fieldErrors: { label: "Required" } };
  }

  // Each method needs its own one number. Checked here so the landlord gets a
  // sentence against the field rather than the CHECK constraint's 23514.
  const blank = (v: string) => v.trim() === "";
  if (input.method === "mpesa_paybill" && blank(input.paybillNumber)) {
    return { success: false, fieldErrors: { paybillNumber: "Required" } };
  }
  if (input.method === "mpesa_till" && blank(input.tillNumber)) {
    return { success: false, fieldErrors: { tillNumber: "Required" } };
  }
  if (input.method === "mpesa_send_money") {
    if (normaliseKenyanPhone(input.mpesaPhone) === null) {
      return {
        success: false,
        fieldErrors: { mpesaPhone: "Enter a Kenyan mobile number." },
      };
    }
  }
  if (input.method === "bank") {
    if (blank(input.bankName)) {
      return { success: false, fieldErrors: { bankName: "Required" } };
    }
    if (blank(input.bankAccountName)) {
      return { success: false, fieldErrors: { bankAccountName: "Required" } };
    }
    if (blank(input.bankAccountNumber)) {
      return { success: false, fieldErrors: { bankAccountNumber: "Required" } };
    }
  }

  const row = {
    label,
    method: input.method,
    paybill_number: input.paybillNumber.trim() || null,
    till_number: input.tillNumber.trim() || null,
    mpesa_phone: input.mpesaPhone.trim() || null,
    account_reference_mode: input.accountReferenceMode,
    account_reference: input.accountReference.trim() || null,
    bank_name: input.bankName.trim() || null,
    bank_account_name: input.bankAccountName.trim() || null,
    bank_account_number: input.bankAccountNumber.trim() || null,
    bank_branch: input.bankBranch.trim() || null,
    instructions: input.instructions.trim() || null,
    is_default: input.isDefault,
    all_properties: input.allProperties,
    // The trigger refuses any block this landlord does not own.
    building_ids: input.allProperties ? [] : input.buildingIds,
  };

  const { error } = input.id
    ? await supabase
        .from("landlord_payout_methods")
        .update(row)
        .eq("id", input.id)
        .eq("landlord_id", user.id)
    : await supabase
        .from("landlord_payout_methods")
        .insert({ ...row, landlord_id: user.id });

  if (error) {
    console.error("[Payout] save failed:", error.code, error.message);
    if (error.code === "28000") {
      return { success: false, error: "That block is not one of yours." };
    }
    if (error.code === "23514") {
      return {
        success: false,
        error: "That destination is missing something a tenant would need.",
      };
    }
    return { success: false, error: "Could not save that." };
  }

  revalidatePath("/dashboard/landlord/settings");
  return { success: true };
}

export async function deletePayoutMethod(id: string): Promise<SaveResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { success: false, error: "You need to be signed in." };

  const { error } = await supabase
    .from("landlord_payout_methods")
    .delete()
    .eq("id", id)
    .eq("landlord_id", user.id);

  if (error) {
    console.error("[Payout] delete failed:", error.message);
    return { success: false, error: "Could not remove that." };
  }
  revalidatePath("/dashboard/landlord/settings");
  return { success: true };
}
