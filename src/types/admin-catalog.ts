import type { Database } from "@/types/database";

export const catalogKinds = ["service", "category", "subcategory"] as const;
export type CatalogKind = (typeof catalogKinds)[number];
export type CatalogStatus = "all" | "published" | "unpublished";

export const catalogVerificationLevels = [
  "basic",
  "standard",
  "certified",
  "background_checked",
] as const satisfies readonly Database["public"]["Enums"]["verification_level"][];

export type CatalogCapabilities = {
  supports_emergency: boolean;
  emergency_response_sla_minutes: number | null;
  is_recurring_capable: boolean;
  min_booking_notice_hours: number | null;
  supports_multi_location: boolean;
  travel_fee_applies: boolean;
  materials_provided_by_provider: boolean;
  materials_provided_by_customer: boolean;
  requires_site_visit_default: boolean;
  allows_remote_service: boolean;
};

export type CatalogRequirements = {
  min_verification_level: (typeof catalogVerificationLevels)[number];
  background_check_required: boolean;
  certification_required: boolean;
  certification_description: string | null;
  min_experience_years: number | null;
  reference_count_required: number | null;
  insurance_required: boolean;
  review_sla_hours: number | null;
};

type CommonValues = {
  name: string;
  slug: string;
  description: string | null;
  is_active: boolean;
};
type SeoValues = { meta_title: string | null; meta_description: string | null };

export type CatalogDraft =
  | {
      kind: "category";
      values: CommonValues &
        SeoValues & {
          is_primary: boolean;
          display_order: number;
          icon: string | null;
        };
    }
  | {
      kind: "subcategory";
      values: CommonValues & {
        category_id: string;
        display_order: number;
      };
    }
  | {
      kind: "service";
      values: CommonValues &
        SeoValues & {
          category_id: string;
          subcategory_id: string | null;
          service_type_id: string;
          short_description: string | null;
          requires_site_visit: boolean;
          keywords: string[];
          capabilities?: CatalogCapabilities | null;
          requirements?: CatalogRequirements | null;
        };
    };

export type CatalogSummary = CommonValues & {
  id: string;
  parentName: string | null;
  updatedAt: string | null;
};

export type CatalogEntry = CatalogDraft & {
  id: string;
  updatedAt: string | null;
  capabilitiesLocked: boolean;
};

export type CatalogChoice = {
  id: string;
  name: string;
  isActive: boolean;
};

export type CatalogOptions = {
  categories: CatalogChoice[];
  subcategories: (CatalogChoice & { categoryId: string | null })[];
  serviceTypes: { id: string; name: string; flow: string }[];
};
