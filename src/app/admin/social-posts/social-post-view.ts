import { formatVisitDateTime } from "@/lib/booking-time";

export const socialPostsPath = "/admin/social-posts";
export const socialPostsPageSize = 25;

export const socialPostLabels = {
  draft: "Draft",
  scheduled: "Scheduled",
  processing: "Sending to Buffer",
  submitted: "Submitted to Buffer",
  published: "Published",
  failed: "Publishing failed",
  needs_review: "Needs review",
  cancelled: "Cancelled",
} as const;

export function socialPostStatusLabel(status: string) {
  return Object.hasOwn(socialPostLabels, status)
    ? socialPostLabels[status as keyof typeof socialPostLabels]
    : "Status unavailable";
}

export const socialPostFilters = [
  { value: "all", label: "All", statuses: [] },
  { value: "drafts", label: "Drafts", statuses: ["draft"] },
  {
    value: "scheduled",
    label: "Scheduled",
    statuses: ["scheduled", "processing"],
  },
  {
    value: "sent",
    label: "Submitted and published",
    statuses: ["submitted", "published"],
  },
  {
    value: "review",
    label: "Needs review",
    statuses: ["failed", "needs_review"],
  },
] as const;

export function readSocialPostFilters(status: unknown, page: unknown) {
  const filter =
    socialPostFilters.find((entry) => entry.value === status) ??
    socialPostFilters[0];
  const safePage =
    typeof page === "string" && /^\d{1,5}$/.test(page)
      ? Math.max(1, Number(page))
      : 1;
  return { filter, page: safePage };
}

export function socialPostHref(id: string) {
  return `${socialPostsPath}/${id}`;
}

export function socialPostsHref(filter: string, page = 1) {
  const search = new URLSearchParams();
  if (filter !== "all") search.set("status", filter);
  if (page > 1) search.set("page", String(page));
  return search.size ? `${socialPostsPath}?${search}` : socialPostsPath;
}

export function socialPostTitle(text: string) {
  const preview = Array.from(text.trim().replace(/\s+/g, " "));
  return preview.length > 92
    ? `${preview.slice(0, 92).join("")}…`
    : preview.join("");
}

export function socialPostDate(value: string | null) {
  return formatVisitDateTime(value);
}
