"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import {
  applicationId,
  applicationsPath,
  landlordApplicationsPath,
  withdrawableApplicationStatus,
} from "./history";

export interface WithdrawalState {
  withdrawn?: true;
  error?: string;
  reason?: "changed" | "sign-in";
}

const changed: WithdrawalState = {
  error:
    "This application has changed or is unavailable. Check its latest status.",
  reason: "changed",
};

const failed: WithdrawalState = {
  error:
    "We couldn’t confirm the withdrawal. Check the application before trying again.",
};

export async function withdrawApplication(
  id: string,
  expectedStatus: string,
  _previous: WithdrawalState,
  fields: FormData,
): Promise<WithdrawalState> {
  const approval = fields.getAll("withdraw");
  const status = withdrawableApplicationStatus.safeParse(expectedStatus);
  if (!applicationId.safeParse(id).success || !status.success) return changed;
  if (approval.length !== 1 || approval[0] !== "confirm") {
    return { error: "Confirm that you want to withdraw this application." };
  }

  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();
    if (authError || !user) {
      return {
        error: "Sign in to withdraw your application.",
        reason: "sign-in",
      };
    }

    const { data: saved, error } = await supabase
      .from("rental_applications")
      .update({ status: "withdrawn" })
      .eq("id", id)
      .eq("applicant_id", user.id)
      .eq("status", status.data)
      .select("id,status")
      .maybeSingle();

    if (error) return error.code === "P0001" ? changed : failed;
    if (!saved) return changed;
    if (saved.id !== id || saved.status !== "withdrawn") return failed;

    revalidatePath(applicationsPath);
    revalidatePath(landlordApplicationsPath);
    return { withdrawn: true };
  } catch {
    return failed;
  }
}
