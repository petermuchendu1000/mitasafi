"use server";

/**
 * Submitting a rental application.
 *
 * A "use server" directive publishes EVERY export of this module as a callable
 * HTTP endpoint, so this module has exactly one export and it authenticates
 * first. An application is not anonymous — inquiries are the anonymous channel.
 *
 * WHAT IS NOT SENT FROM HERE
 *   landlord_id, applicant_id and status. The client holds no INSERT privilege
 *   on any of them; a BEFORE INSERT trigger reads the landlord from the listing
 *   and takes the applicant from the JWT. That is what stops an application
 *   being filed against a landlord who never advertised it — the hole that is
 *   still open on `inquiries`, where the insert policy is WITH CHECK (true).
 */

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { notifyApplicationSubmitted } from "@/lib/notifications/emit";

const applicationInput = z.object({
  listingId: z.string().uuid(),
  fullName: z.string(),
  email: z.string().nullable(),
  phone: z.string(),
  occupation: z.string().nullable(),
  employer: z.string().nullable(),
  monthlyIncome: z.number().finite().nullable(),
  householdSize: z.number().int().nullable(),
  moveInDate: z.string().nullable(),
  leaseMonths: z.number().int().nullable(),
  message: z.string().nullable(),
});

export type ApplicationInput = z.infer<typeof applicationInput>;
export type SubmitResult =
  | { success: true; applicationId: string }
  | { success: false; error: string; checkApplications?: true };

const MISSING_TABLE = new Set(["42P01", "PGRST205", "PGRST106"]);

function clean(value: string | null): string | null {
  if (value === null) return null;
  const t = value.trim();
  return t === "" ? null : t;
}

export async function submitRentalApplication(
  submitted: ApplicationInput,
): Promise<SubmitResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return {
      success: false,
      error:
        "Please sign in to apply. It takes a moment and keeps your details yours.",
    };
  }

  const parsed = applicationInput.safeParse(submitted);
  if (!parsed.success) {
    return { success: false, error: "Please check the details you entered." };
  }
  const input = parsed.data;
  const fullName = clean(input.fullName);
  const phone = clean(input.phone);
  if (!fullName) return { success: false, error: "Please give your name." };
  if (!phone) {
    return { success: false, error: "Please give a phone number." };
  }

  // Do not rely on a hidden Apply button or on the insert trigger alone.
  // This server action is itself a public endpoint, so verify the target is
  // an active rental before accepting any application payload.
  const { data: listing, error: listingError } = await supabase
    .from("listings")
    .select("id, status, intent")
    .eq("id", input.listingId)
    .maybeSingle();

  if (listingError || !listing) {
    return { success: false, error: "This listing is no longer available." };
  }
  if (listing.status !== "active" || (listing.intent ?? "rent") !== "rent") {
    return {
      success: false,
      error: "This listing is not accepting rental applications.",
    };
  }

  const { data: saved, error } = await supabase.from("rental_applications").insert({
    listing_id: input.listingId,
    full_name: fullName,
    email: clean(input.email),
    phone,
    occupation: clean(input.occupation),
    employer: clean(input.employer),
    monthly_income: input.monthlyIncome,
    household_size: input.householdSize,
    move_in_date: input.moveInDate,
    lease_months: input.leaseMonths,
    message: clean(input.message),
  }).select("id").maybeSingle();

  if (error) {
    console.error("[Apply] insert failed:", error.code);

    if (MISSING_TABLE.has(error.code ?? "")) {
      return {
        success: false,
        error: "Applications are not switched on yet. Use Contact instead.",
      };
    }
    // The partial unique index on (listing_id, applicant_id) for open statuses.
    if (error.code === "23505") {
      return {
        success: false,
        error: "You already have an application for this home.",
        checkApplications: true,
      };
    }
    // The trigger's own refusals: listing not visible, or not accepting.
    if (error.code === "P0002") {
      return { success: false, error: "This listing is no longer available." };
    }
    if (error.code === "P0001") {
      return {
        success: false,
        error: "This listing is not accepting applications.",
      };
    }
    if (error.code === "23514") {
      return { success: false, error: "Please check the details you entered." };
    }
    return { success: false, error: "Could not send your application." };
  }

  if (!saved?.id) {
    return {
      success: false,
      error: "We couldn’t confirm that your application was sent.",
      checkApplications: true,
    };
  }
  revalidatePath("/dashboard/applications");
  revalidatePath("/dashboard/landlord/applications");

  // The application is saved. Telling the landlord is a best-effort step
  // AFTER that fact: it is awaited so the work finishes before the server
  // action returns, but it cannot throw and cannot change what the
  // applicant is told. A landlord who misses an application loses the
  // tenant to whoever answered first, which is why it is worth doing at
  // all — and why it must never turn a successful submission into an error
  // on the applicant's screen.
  await notifyApplicationSubmitted({
    listingId: input.listingId,
    applicantUserId: user.id,
    applicantName: fullName,
  });

  return { success: true, applicationId: saved.id };
}
