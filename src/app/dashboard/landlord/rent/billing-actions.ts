"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { formatCivil, nairobiToday } from "@/lib/landlord/rent-status";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { rentBillingStartOptions } from "./billing-setup-dates";

export interface RentBillingSetupState {
  startsOn?: string;
  error?: string;
}

const policy = z.object({ starts_on: z.string().regex(/^\d{4}-\d{2}-01$/) });

export async function enableRentBilling(
  _previous: RentBillingSetupState,
  form: FormData,
): Promise<RentBillingSetupState> {
  const requested = form.get("firstMonth");
  const options = rentBillingStartOptions(formatCivil(nairobiToday()));
  if (typeof requested !== "string" || !options.includes(requested)) {
    return {
      error:
        "Choose this month or next month. Refresh the page if the date has changed.",
    };
  }

  try {
    const supabase = await createClient();
    const authentication = await supabase.auth.getUser();
    if (authentication.error || !authentication.data.user) {
      return { error: "Sign in to turn on rent billing." };
    }
    const { data, error } = await createAdminClient().rpc(
      "activate_landlord_rent_billing",
      {
        p_actor_id: authentication.data.user.id,
        p_first_period: requested,
      },
    );
    const activated = policy.safeParse(data);
    if (error || !activated.success) {
      return { error: "Couldn’t turn on rent billing. Try again." };
    }
    revalidatePath("/dashboard/landlord/rent");
    return { startsOn: activated.data.starts_on };
  } catch {
    return { error: "Couldn’t turn on rent billing. Try again." };
  }
}
