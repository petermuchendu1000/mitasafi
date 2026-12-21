import { z } from "zod";

export const homeJourneyPath = "/admin/home-journey";
export const homeJourneyPageSize = 20;
export const homeJourneyLeadReference = z.string().uuid();
export const homeJourneyLeadStatus = z.enum(["new", "in_progress", "closed"]);
export const homeJourneyQueueStatus = z.enum([
  "new",
  "in_progress",
  "closed",
  "all",
]);
export const homeJourneyTime = z.string().datetime({ offset: true });
export const homeJourneyAdminNotes = z.string().max(4000);

export type HomeJourneyLeadStatus = z.infer<typeof homeJourneyLeadStatus>;
export type HomeJourneyQueueStatus = z.infer<typeof homeJourneyQueueStatus>;

export const homeJourneyStatusLabels = {
  new: "New",
  in_progress: "In progress",
  closed: "Closed",
  all: "All leads",
} satisfies Record<HomeJourneyQueueStatus, string>;

export function homeJourneyLeadHref(id: string) {
  return `${homeJourneyPath}/${id}`;
}

export function homeJourneyQueueHref(
  status: HomeJourneyQueueStatus,
  after?: string,
) {
  const params = new URLSearchParams();
  if (status !== "new") params.set("status", status);
  if (after) params.set("after", after);
  const query = params.toString();
  return query ? `${homeJourneyPath}?${query}` : homeJourneyPath;
}

export function parseHomeJourneyCursor(value: unknown) {
  if (typeof value !== "string" || value.length > 100) return null;
  const parts = value.split("|");
  const [at, id] = parts;
  if (
    parts.length !== 2 ||
    !homeJourneyTime.safeParse(at).success ||
    !homeJourneyLeadReference.safeParse(id).success
  )
    return null;
  return { at, id };
}

const dateTime = new Intl.DateTimeFormat("en-KE", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Africa/Nairobi",
});

export function formatHomeJourneyTime(value: string) {
  return dateTime.format(new Date(value));
}
