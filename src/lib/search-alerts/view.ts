export const savedSearchColumns =
  "id,intent,name,areas,property_types,bedrooms_min,bedrooms_max,price_min,price_max,verified_only,available_now,search_query,has_tour,browse_filters,frequency,notify_email,notify_sms,is_active,email_confirmed_at,sms_confirmed_at,email_delivery_needs_review,sms_delivery_needs_review,last_sent_at,email,phone" as const;

export interface BrowseAlertFilters {
  area?: string;
  location?: string;
  currency?: "KES";
  residential?: boolean;
}

export interface SavedSearch {
  id: string;
  intent: "rent" | "sale";
  name: string | null;
  areas: string[] | null;
  property_types: string[] | null;
  bedrooms_min: number | null;
  bedrooms_max: number | null;
  price_min: number | null;
  price_max: number | null;
  verified_only: boolean | null;
  available_now: boolean | null;
  search_query: string | null;
  has_tour: boolean;
  browse_filters: BrowseAlertFilters | null;
  frequency: string;
  notify_email: boolean | null;
  notify_sms: boolean | null;
  is_active: boolean | null;
  email_confirmed_at: string | null;
  sms_confirmed_at: string | null;
  email_delivery_needs_review: boolean | null;
  sms_delivery_needs_review: boolean | null;
  last_sent_at: string | null;
  email: string | null;
  phone: string | null;
}

export interface SearchAlertReceipt {
  success: true;
  alert_id?: string;
  verified: boolean;
  confirmationRequired: boolean;
  confirmationSent: boolean;
}

export function readSearchAlertReceipt(
  value: unknown,
): SearchAlertReceipt | null {
  if (!value || typeof value !== "object") return null;
  const fields = value as Record<string, unknown>;
  if (
    fields.success !== true ||
    typeof fields.verified !== "boolean" ||
    typeof fields.confirmationRequired !== "boolean" ||
    typeof fields.confirmationSent !== "boolean"
  )
    return null;
  return {
    success: true,
    ...(typeof fields.alert_id === "string" && { alert_id: fields.alert_id }),
    verified: fields.verified,
    confirmationRequired: fields.confirmationRequired,
    confirmationSent: fields.confirmationSent,
  };
}
