"use server";

import { revalidatePath } from "next/cache";
import { updateHomeJourneyLead } from "./data";
import {
  homeJourneyAdminNotes,
  homeJourneyLeadHref,
  homeJourneyLeadReference,
  homeJourneyLeadStatus,
  homeJourneyPath,
} from "./home-journey-view";

export interface HomeJourneyLeadResult {
  result?: "saved" | "error";
  message?: string;
}

export async function saveHomeJourneyLead(
  id: string,
  expected: string,
  _previous: HomeJourneyLeadResult,
  form: FormData,
): Promise<HomeJourneyLeadResult> {
  const leadId = homeJourneyLeadReference.safeParse(id);
  const current = homeJourneyLeadStatus.safeParse(expected);
  const next = homeJourneyLeadStatus.safeParse(form.get("status"));
  const rawNotes = form.get("admin_notes");
  const notes = homeJourneyAdminNotes.safeParse(
    typeof rawNotes === "string" ? rawNotes.trim() : "",
  );
  if (!leadId.success || !current.success || !next.success || !notes.success) {
    return {
      result: "error",
      message: "Check the lead status and keep notes under 4,000 characters.",
    };
  }

  const status = await updateHomeJourneyLead({
    id: leadId.data,
    expected: current.data,
    status: next.data,
    notes: notes.data,
  });
  if (status === "saved" || status === "unchanged") {
    revalidatePath(homeJourneyPath);
    revalidatePath(homeJourneyLeadHref(leadId.data));
    return {
      result: "saved",
      message: status === "saved" ? "Lead updated." : "No changes to save.",
    };
  }
  if (status === "denied") {
    return {
      result: "error",
      message: "We couldn’t verify your admin access.",
    };
  }
  if (status === "changed" || status === "unavailable") {
    return {
      result: "error",
      message: "This lead changed or is unavailable. Reload it before trying again.",
    };
  }
  if (status === "invalid") {
    return {
      result: "error",
      message: "Check the lead status and notes before trying again.",
    };
  }
  return {
    result: "error",
    message: "We couldn’t confirm the update. Check the lead before trying again.",
  };
}
