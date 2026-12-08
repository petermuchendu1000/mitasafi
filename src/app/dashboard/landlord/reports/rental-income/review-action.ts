"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getCachedRoles, getCachedUser } from "@/lib/cache/queries";
import { hasRole } from "@/lib/identity/roles";
import {
  rentalIncomeMonth,
  rentalIncomePath,
  rentalIncomePropertyKey,
} from "@/lib/landlord/rental-income";
import { createAdminClient } from "@/lib/supabase/admin";

export type RentalReviewAction = { outcome?: "saved" | "changed" | "error" };

const revisionToken = z.string().regex(/^[a-f0-9]{64}$/);
const result = z.discriminatedUnion("outcome", [
  z.object({ outcome: z.literal("saved"), id: z.string().uuid() }),
  z.object({ outcome: z.enum(["changed", "unavailable"]) }),
]);

export async function saveRentalReview(
  month: string,
  property: string,
  revision: string,
  _state: RentalReviewAction,
  _form: FormData,
): Promise<RentalReviewAction> {
  const period = rentalIncomeMonth(month);
  const scope = rentalIncomePropertyKey.safeParse(property);
  const preview = revisionToken.safeParse(revision);
  if (!period || !scope.success || !preview.success)
    return { outcome: "error" };

  try {
    const [session, roles] = await Promise.all([
      getCachedUser(),
      getCachedRoles(),
    ]);
    if (
      session.error ||
      !session.user ||
      roles.error ||
      !hasRole(roles.roles, "landlord")
    )
      return { outcome: "error" };
    const saved = await createAdminClient()
      .rpc("save_landlord_erits_review", {
        p_actor_id: session.user.id,
        p_month: `${period}-01`,
        p_scope: scope.data,
        p_revision: preview.data,
      })
      .abortSignal(AbortSignal.timeout(15_000));
    const parsed = result.safeParse(saved.data);
    if (saved.error || !parsed.success || parsed.data.outcome === "unavailable")
      return { outcome: "error" };
    revalidatePath(rentalIncomePath);
    return { outcome: parsed.data.outcome };
  } catch {
    return { outcome: "error" };
  }
}
