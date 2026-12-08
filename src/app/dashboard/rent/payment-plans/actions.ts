"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import {
  rentPlanMutation,
  rentPlanId,
  tenantRentPaymentPlansPath,
} from "@/lib/landlord/rent-payment-plans";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

const selection = z.enum(["accept", "decline"]);

export interface RentPlanDecisionState {
  error?: string;
  decision?: "accepted" | "declined";
}

export async function decidePaymentPlan(
  planId: string,
  _previous: RentPlanDecisionState,
  fields: FormData,
): Promise<RentPlanDecisionState> {
  const values = fields.getAll("decision");
  const choice = selection.safeParse(values.length === 1 ? values[0] : null);
  if (!rentPlanId.safeParse(planId).success || !choice.success) {
    return { error: "Choose whether to accept or decline this plan." };
  }

  try {
    const supabase = await createClient();
    const { data, error: authError } = await supabase.auth.getUser();
    if (authError || !data.user)
      return { error: "Sign in to respond to this plan." };

    const { data: result, error } = await createAdminClient()
      .rpc("decide_rent_payment_plan", {
        p_actor_id: data.user.id,
        p_plan_id: planId,
        p_action: choice.data,
      })
      .abortSignal(AbortSignal.timeout(6_000));
    const saved = rentPlanMutation.safeParse(result);
    if (error || !saved.success)
      return { error: "Couldn’t save your response. Try again." };

    revalidatePath(tenantRentPaymentPlansPath);
    revalidatePath("/dashboard/rent");
    const wanted = choice.data === "accept" ? "accepted" : "declined";
    if (saved.data.outcome === wanted && saved.data.plan_id === planId) {
      return { decision: wanted };
    }
    if (saved.data.outcome === "stale") {
      return {
        error:
          "This offer has changed or expired. Ask your landlord for a new plan.",
      };
    }
    return {
      error: "This offer is no longer available. Check the latest plan status.",
    };
  } catch {
    return { error: "Couldn’t save your response. Try again." };
  }
}
