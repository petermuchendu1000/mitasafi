"use server";

import { revalidatePath } from "next/cache";
import { recordContactReview } from "./data";
import {
  contactReference,
  contactReviewCaseHref,
  contactReviewOutcome,
  contactReviewPath,
  contactReviewState,
} from "./contact-review-view";

export interface ContactReviewResult {
  result?: "saved" | "error";
  message?: string;
}

export async function saveContactReview(
  id: string,
  expected: string,
  _previous: ContactReviewResult,
  form: FormData,
): Promise<ContactReviewResult> {
  const caseId = contactReference.safeParse(id);
  const current = contactReviewState.safeParse(expected);
  const outcome = contactReviewOutcome.safeParse(form.get("outcome"));
  if (!caseId.success || !current.success || !outcome.success) {
    return { result: "error", message: "Choose a review outcome." };
  }

  const status = await recordContactReview({
    id: caseId.data,
    expected: current.data,
    outcome: outcome.data,
  });
  if (status === "saved" || status === "unchanged") {
    revalidatePath(contactReviewPath);
    revalidatePath(contactReviewCaseHref(caseId.data));
    return { result: "saved", message: "Review recorded." };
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
      message: "This case changed. Reload the case to check its latest review.",
    };
  }
  return {
    result: "error",
    message:
      "We couldn’t confirm the review. Check the case before trying again.",
  };
}
