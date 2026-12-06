"use server";

import { revalidatePath, updateTag } from "next/cache";
import { z } from "zod";
import { requireAdmin } from "@/lib/identity/require-admin";
import { localSearchInventoryTag } from "@/lib/site/local-search-cache";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  catalogKinds,
  catalogVerificationLevels,
  type CatalogDraft,
  type CatalogEntry,
  type CatalogKind,
  type CatalogOptions,
  type CatalogStatus,
  type CatalogSummary,
} from "@/types/admin-catalog";

const kindSchema = z.enum(catalogKinds);
const idSchema = z.string().uuid();
const pageSize = 15;
const catalogErrors = new Set([
  "Admin access required.",
  "Choose a parent category.",
  "Choose an active parent category.",
  "Choose an active subcategory.",
  "Choose a valid service type.",
  "This subcategory belongs to another category.",
  "Move its services before moving this subcategory.",
  "Unpublish active subcategories and services before unpublishing this category.",
  "Unpublish active services before unpublishing this subcategory.",
  "Service capabilities are locked after the first booking.",
  "Requirements with automatic approval rules cannot be cleared here.",
  "Enter valid notice hours and an emergency response time when emergency support is enabled.",
  "Enter valid experience, reference count and review hours.",
]);
const tables = {
  service: "services",
  category: "service_categories",
  subcategory: "service_subcategories",
} as const;

const text = (max: number) => z.string().trim().max(max).nullable();
const integer = (min: number, max: number) =>
  z.number().int().min(min).max(max);
const common = z.object({
  name: z.string().trim().min(1, "Enter a name.").max(100),
  slug: z
    .string()
    .trim()
    .max(100)
    .regex(
      /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
      "Use lowercase letters, numbers, and single hyphens.",
    ),
  description: text(4000),
  is_active: z.boolean(),
});
const seo = { meta_title: text(100), meta_description: text(300) };
const capabilities = z
  .object({
    supports_emergency: z.boolean(),
    emergency_response_sla_minutes: integer(1, 100_000).nullable(),
    is_recurring_capable: z.boolean(),
    min_booking_notice_hours: integer(0, 8760).nullable(),
    supports_multi_location: z.boolean(),
    travel_fee_applies: z.boolean(),
    materials_provided_by_provider: z.boolean(),
    materials_provided_by_customer: z.boolean(),
    requires_site_visit_default: z.boolean(),
    allows_remote_service: z.boolean(),
  })
  .refine(
    (values) =>
      !values.supports_emergency ||
      values.emergency_response_sla_minutes !== null,
    {
      path: ["emergency_response_sla_minutes"],
      message: "Enter a response time for emergency service.",
    },
  );
const requirements = z
  .object({
    min_verification_level: z.enum(catalogVerificationLevels),
    background_check_required: z.boolean(),
    certification_required: z.boolean(),
    certification_description: text(300),
    min_experience_years: integer(0, 80).nullable(),
    reference_count_required: integer(0, 50).nullable(),
    insurance_required: z.boolean(),
    review_sla_hours: integer(1, 8760).nullable(),
  })
  .refine(
    (values) =>
      !values.certification_required ||
      Boolean(values.certification_description),
    {
      path: ["certification_description"],
      message: "Enter the certification that providers need.",
    },
  );

const draftSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("category"),
    values: common.extend({
      ...seo,
      display_order: integer(0, 10_000),
      is_primary: z.boolean(),
      icon: text(60),
    }),
  }),
  z.object({
    kind: z.literal("subcategory"),
    values: common.extend({
      display_order: integer(0, 10_000),
      category_id: idSchema,
    }),
  }),
  z.object({
    kind: z.literal("service"),
    values: common.extend({
      ...seo,
      category_id: idSchema,
      subcategory_id: idSchema.nullable(),
      service_type_id: idSchema,
      short_description: text(240),
      requires_site_visit: z.boolean(),
      keywords: z.array(z.string().trim().min(1).max(50)).max(20),
      capabilities: capabilities.nullish(),
      requirements: requirements.nullish(),
    }),
  }),
]);

type CatalogPage = {
  items: CatalogSummary[];
  total: number;
  page: number;
  totalPages: number;
  error?: true;
};

export async function getAdminCatalog(input: {
  kind: CatalogKind;
  page: number;
  query: string;
  status: CatalogStatus;
}): Promise<CatalogPage> {
  const criteria = z
    .object({
      kind: kindSchema,
      page: integer(1, 1_000_000),
      query: z.string().trim().max(100),
      status: z.enum(["all", "published", "unpublished"]),
    })
    .safeParse(input);
  const failure: CatalogPage = {
    items: [],
    total: 0,
    totalPages: 0,
    page: criteria.data?.page ?? 1,
    error: true,
  };
  if (!criteria.success) return failure;

  try {
    const { error: authError } = await requireAdmin();
    if (authError) return failure;

    const { kind, page, query, status } = criteria.data;
    const admin = createAdminClient();
    const offset = (page - 1) * pageSize;
    const selection = admin
      .from(tables[kind])
      .select("id, name, slug, description, is_active, updated_at", {
        count: "exact",
      });
    if (query) {
      const literal = query.replace(/[\\%_]/g, "\\$&");
      const quoted = `"%${literal.replace(/[\\"]/g, "\\$&")}%"`;
      selection.or(`name.ilike.${quoted},slug.ilike.${quoted}`);
    }
    if (status === "published") selection.eq("is_active", true);
    if (status === "unpublished") selection.not("is_active", "is", true);

    const { data, count, error } = await selection
      .order("name")
      .order("id")
      .range(offset, offset + pageSize - 1);
    if (error) {
      if (error.code === "PGRST103" && page > 1) {
        const first = await getAdminCatalog({ ...criteria.data, page: 1 });
        if (!first.error) return { ...first, items: [], page };
      }
      return failure;
    }

    const rows = data ?? [];
    const parents = new Map<string, string>();
    if (kind !== "category" && rows.length) {
      const ids = rows.map(({ id }) => id);
      const childParents = await admin
        .from(tables[kind])
        .select("id, category:service_categories(name)")
        .in("id", ids);
      if (childParents.error) return failure;
      for (const row of childParents.data ?? []) {
        if (row.category) parents.set(row.id, row.category.name);
      }
    }

    const total = count ?? 0;
    return {
      page,
      total,
      totalPages: Math.ceil(total / pageSize),
      items: rows.map((row) => ({
        id: row.id,
        name: row.name,
        slug: row.slug,
        description: row.description,
        is_active: row.is_active === true,
        updatedAt: row.updated_at,
        parentName: parents.get(row.id) ?? null,
      })),
    };
  } catch {
    return failure;
  }
}

export async function getAdminCatalogEntry(
  kind: CatalogKind,
  id: string,
): Promise<{ entry: CatalogEntry | null; error?: true }> {
  const failure = { entry: null, error: true } as const;
  if (!kindSchema.safeParse(kind).success || !idSchema.safeParse(id).success)
    return { entry: null };

  try {
    const { error } = await requireAdmin();
    if (error) return failure;
    const admin = createAdminClient();

    if (kind === "category") {
      const result = await admin
        .from("service_categories")
        .select(
          "id,name,slug,description,is_active,is_primary,display_order,icon,meta_title,meta_description,updated_at",
        )
        .eq("id", id)
        .maybeSingle();
      if (result.error) return failure;
      if (!result.data) return { entry: null };
      const { id: rowId, updated_at, ...row } = result.data;
      return {
        entry: {
          id: rowId,
          updatedAt: updated_at,
          kind,
          capabilitiesLocked: false,
          values: {
            ...row,
            is_active: row.is_active === true,
            is_primary: row.is_primary === true,
          },
        },
      };
    }

    if (kind === "subcategory") {
      const result = await admin
        .from("service_subcategories")
        .select(
          "id,name,slug,description,is_active,category_id,display_order,updated_at",
        )
        .eq("id", id)
        .maybeSingle();
      if (result.error) return failure;
      if (!result.data) return { entry: null };
      const { id: rowId, updated_at, ...row } = result.data;
      return {
        entry: {
          id: rowId,
          updatedAt: updated_at,
          kind,
          capabilitiesLocked: false,
          values: {
            ...row,
            category_id: row.category_id ?? "",
            is_active: row.is_active === true,
          },
        },
      };
    }

    const [service, bookings] = await Promise.all([
      admin
        .from("services")
        .select(
          `id,name,slug,description,short_description,is_active,category_id,subcategory_id,service_type_id,
          requires_site_visit,keywords,meta_title,meta_description,updated_at,
          capabilities:service_capabilities!service_capabilities_service_id_fkey(
            supports_emergency,emergency_response_sla_minutes,is_recurring_capable,min_booking_notice_hours,
            supports_multi_location,travel_fee_applies,materials_provided_by_provider,materials_provided_by_customer,
            requires_site_visit_default,allows_remote_service,is_immutable
          ),
          requirements:service_verification_requirements!service_verification_requirements_service_id_fkey(
            min_verification_level,background_check_required,certification_required,certification_description,
            min_experience_years,reference_count_required,insurance_required,review_sla_hours
          )`,
        )
        .eq("id", id)
        .maybeSingle(),
      admin.from("bookings").select("id").eq("service_id", id).limit(1),
    ]);
    if (service.error || bookings.error) return failure;
    if (!service.data) return { entry: null };
    const {
      id: rowId,
      updated_at,
      capabilities: config,
      requirements: required,
      ...row
    } = service.data;
    return {
      entry: {
        id: rowId,
        updatedAt: updated_at,
        kind,
        capabilitiesLocked: Boolean(
          config?.is_immutable || bookings.data?.length,
        ),
        values: {
          ...row,
          is_active: row.is_active === true,
          requires_site_visit: row.requires_site_visit === true,
          keywords: row.keywords ?? [],
          capabilities: config
            ? {
                supports_emergency: config.supports_emergency === true,
                emergency_response_sla_minutes:
                  config.emergency_response_sla_minutes,
                is_recurring_capable: config.is_recurring_capable === true,
                min_booking_notice_hours: config.min_booking_notice_hours,
                supports_multi_location:
                  config.supports_multi_location === true,
                travel_fee_applies: config.travel_fee_applies === true,
                materials_provided_by_provider:
                  config.materials_provided_by_provider === true,
                materials_provided_by_customer:
                  config.materials_provided_by_customer === true,
                requires_site_visit_default:
                  config.requires_site_visit_default === true,
                allows_remote_service: config.allows_remote_service === true,
              }
            : null,
          requirements: required
            ? {
                ...required,
                background_check_required:
                  required.background_check_required === true,
                certification_required:
                  required.certification_required === true,
                insurance_required: required.insurance_required === true,
              }
            : null,
        },
      },
    };
  } catch {
    return failure;
  }
}

async function collectRows<T>(
  read: (
    start: number,
    end: number,
  ) => PromiseLike<{ data: T[] | null; error: unknown }>,
): Promise<T[]> {
  const items: T[] = [];
  const batch = 250;
  for (let offset = 0; ; offset += batch) {
    const { data, error } = await read(offset, offset + batch - 1);
    if (error || !data) throw new Error("Couldn’t load catalog choices.");
    items.push(...data);
    if (data.length < batch) return items;
  }
}

export async function getAdminCatalogOptions(): Promise<{
  options: CatalogOptions | null;
  error?: true;
}> {
  try {
    const { error } = await requireAdmin();
    if (error) return { options: null, error: true };
    const admin = createAdminClient();
    const [categories, subcategories, types] = await Promise.all([
      collectRows((from, to) =>
        admin
          .from("service_categories")
          .select("id,name,is_active")
          .order("name")
          .order("id")
          .range(from, to),
      ),
      collectRows((from, to) =>
        admin
          .from("service_subcategories")
          .select("id,name,is_active,category_id")
          .order("name")
          .order("id")
          .range(from, to),
      ),
      collectRows((from, to) =>
        admin
          .from("service_types")
          .select("id,name,booking_flow")
          .order("name")
          .order("id")
          .range(from, to),
      ),
    ]);
    return {
      options: {
        categories: categories.map(({ id, name, is_active }) => ({
          id,
          name,
          isActive: is_active === true,
        })),
        subcategories: subcategories.map(
          ({ id, name, is_active, category_id }) => ({
            id,
            name,
            isActive: is_active === true,
            categoryId: category_id,
          }),
        ),
        serviceTypes: types.map(({ id, name, booking_flow }) => ({
          id,
          name,
          flow: booking_flow,
        })),
      },
    };
  } catch {
    return { options: null, error: true };
  }
}

export async function saveAdminCatalog(
  draft: CatalogDraft,
  id?: string,
  expectedUpdatedAt?: string | null,
): Promise<{
  success: boolean;
  id?: string;
  error?: string;
  stale?: true;
  fieldErrors?: Record<string, string>;
}> {
  const input = draftSchema.safeParse(draft);
  if (!input.success) {
    const fieldErrors = Object.fromEntries(
      input.error.issues.map((issue) => [
        issue.path.slice(1).join("."),
        issue.message,
      ]),
    );
    return {
      success: false,
      error: "Check the highlighted fields.",
      fieldErrors,
    };
  }
  if (
    (id !== undefined && !idSchema.safeParse(id).success) ||
    !z
      .string()
      .datetime({ offset: true })
      .nullish()
      .safeParse(expectedUpdatedAt).success
  ) {
    return {
      success: false,
      error: "This catalog entry could not be identified.",
    };
  }

  try {
    const { userId, error: authError } = await requireAdmin();
    if (authError || !userId)
      return { success: false, error: "Admin access required." };

    const { kind, values } = input.data;
    const { data, error } = await createAdminClient().rpc(
      "save_service_catalog_entry",
      {
        p_kind: kind,
        p_admin_id: userId,
        p_values: values,
        p_id: id,
        p_expected_updated_at: expectedUpdatedAt || undefined,
      },
    );
    if (error) {
      if (error.code === "23505")
        return {
          success: false,
          error: "A catalog entry already uses this name or slug.",
        };
      if (error.code === "23503")
        return {
          success: false,
          error:
            "A selected catalog item no longer exists. Refresh and try again.",
        };
      if (
        error.code === "23514" &&
        error.message.startsWith("Cannot change service_type_id")
      ) {
        return {
          success: false,
          error:
            "Booking flow is locked once a service has bookings or enters verification.",
        };
      }
      if (catalogErrors.has(error.message)) {
        return { success: false, error: error.message };
      }
      console.error("[Admin catalog] Save failed:", error.code);
      return {
        success: false,
        error: "Couldn’t save this catalog entry. Try again.",
      };
    }
    if (!data)
      return {
        success: false,
        stale: true,
        error: "This entry has changed. Refresh before saving again.",
      };

    revalidatePath("/admin/services");
    revalidatePath("/services");
    revalidatePath("/services/browse");
    revalidatePath("/services/provider/[id]", "page");
    revalidatePath("/services/provider/[id]/service/[serviceId]", "page");
    revalidatePath("/services/provider/[id]/request", "page");
    revalidatePath("/dashboard/provider/services", "layout");
    updateTag(localSearchInventoryTag);
    revalidatePath("/sitemap.xml");
    return { success: true, id: data };
  } catch {
    return {
      success: false,
      error: "Couldn’t save this catalog entry. Try again.",
    };
  }
}
