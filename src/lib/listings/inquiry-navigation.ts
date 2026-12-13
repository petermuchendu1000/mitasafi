import { sanitizeUUID } from "@/lib/security/sanitize";

export const landlordInquiryInboxPath = "/dashboard/inquiries";

export function inquiryHighlight(values: readonly string[]): string | null {
  if (values.length === 0) return null;
  return values.length === 1 ? (sanitizeUUID(values[0]) ?? "") : "";
}

export function landlordInquiryInboxHref(highlight: string | null) {
  return highlight === null
    ? landlordInquiryInboxPath
    : `${landlordInquiryInboxPath}?highlight=${highlight}`;
}
