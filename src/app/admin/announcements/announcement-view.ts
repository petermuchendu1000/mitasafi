import {
  announcementAudiences,
  type AnnouncementAudience,
} from "@/lib/services/announcement-model";

export const announcementsPath = "/admin/announcements";

export function announcementHref(status = "draft", page = 1) {
  const search = new URLSearchParams();
  if (status !== "draft") search.set("status", status);
  if (page > 1) search.set("page", String(page));
  return search.size
    ? `${announcementsPath}?${search.toString()}`
    : announcementsPath;
}

export function announcementCaseHref(id: string) {
  return `${announcementsPath}/${encodeURIComponent(id)}`;
}

export function audienceLabel(audience: AnnouncementAudience) {
  return (
    announcementAudiences.find(({ value }) => value === audience)?.label ??
    "Audience unavailable"
  );
}

export function statusLabel(status: string) {
  if (status === "published") return "Published";
  if (status === "archived") return "Archived";
  return "Draft";
}

const time = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Africa/Nairobi",
});

export function announcementDate(value: string) {
  return `${time.format(new Date(value))} EAT`;
}

export function formatAccounts(value: number) {
  return `${value.toLocaleString("en-KE")} ${value === 1 ? "account" : "accounts"}`;
}
