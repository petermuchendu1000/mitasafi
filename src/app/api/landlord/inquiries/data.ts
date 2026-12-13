import type { Database } from "@/types/database";

export const inquiryStatuses = [
  "new",
  "viewed",
  "contacted",
  "viewing_scheduled",
  "converted",
  "archived",
] as const;

export type InquiryStatus = (typeof inquiryStatuses)[number];

export function isInquiryStatus(value: string | null): value is InquiryStatus {
  return inquiryStatuses.some((status) => status === value);
}

export const inquirySelection = `
  id,
  listing_id,
  name,
  email,
  phone,
  message,
  request_viewing,
  preferred_viewing_time,
  preferred_viewing_day,
  status,
  landlord_notes,
  source,
  created_at,
  listings!inner (title, area)
`;

type RawInquiry = Pick<
  Database["public"]["Tables"]["inquiries"]["Row"],
  | "id"
  | "listing_id"
  | "name"
  | "email"
  | "phone"
  | "message"
  | "request_viewing"
  | "preferred_viewing_time"
  | "preferred_viewing_day"
  | "status"
  | "landlord_notes"
  | "source"
  | "created_at"
> & { listings: { title: string | null; area: string | null } | null };

export function formatInquiry({ listings, ...inquiry }: RawInquiry) {
  return {
    ...inquiry,
    listing_title: listings?.title || "Unknown Listing",
    listing_area: listings?.area || "Unknown Area",
    request_viewing: inquiry.request_viewing ?? false,
    status: isInquiryStatus(inquiry.status) ? inquiry.status : "new" as const,
    source: inquiry.source ?? "listing_page",
    created_at: inquiry.created_at ?? "",
  };
}
