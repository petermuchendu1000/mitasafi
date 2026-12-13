import { z } from "zod";

export const contactReviewPath = "/admin/contact-review";
export const contactReviewPageSize = 20;
export const contactReference = z.string().uuid();
export const contactReviewOutcome = z.enum(["follow_up", "handled"]);
export const contactReviewState = z.enum([
  "needs_review",
  "follow_up",
  "handled",
]);
export const contactReviewTime = z.string().datetime({ offset: true });
export type ContactReviewState = z.infer<typeof contactReviewState>;

export const contactReviewLabels = {
  needs_review: "Needs review",
  follow_up: "Follow-up",
  handled: "Handled",
} satisfies Record<ContactReviewState, string>;

export function contactReviewCaseHref(id: string) {
  return `${contactReviewPath}/${id}`;
}

export function contactReviewQueueHref(
  state: ContactReviewState,
  after?: string,
) {
  const params = new URLSearchParams();
  if (state !== "needs_review") params.set("state", state);
  if (after) params.set("after", after);
  const query = params.toString();
  return query ? `${contactReviewPath}?${query}` : contactReviewPath;
}

export function parseContactReviewCursor(value: unknown) {
  if (typeof value !== "string" || value.length > 80) return null;
  const parts = value.split("|");
  const [at, id] = parts;
  if (
    parts.length !== 2 ||
    !contactReviewTime.safeParse(at).success ||
    !contactReference.safeParse(id).success
  )
    return null;
  return { at, id };
}

const dateTime = new Intl.DateTimeFormat("en-KE", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Africa/Nairobi",
});

export function formatContactReviewTime(value: string) {
  return dateTime.format(new Date(value));
}
