import { revalidatePath, updateTag } from "next/cache";
import { requireAdmin } from "@/lib/identity/require-admin";
import {
  getAdminCatalog,
  getAdminCatalogEntry,
  getAdminCatalogOptions,
  saveAdminCatalog,
} from "@/lib/services/admin-catalog";
import { createAdminClient } from "@/lib/supabase/admin";
import type { CatalogDraft } from "@/types/admin-catalog";

jest.mock("next/cache", () => ({
  revalidatePath: jest.fn(),
  updateTag: jest.fn(),
}));
jest.mock("@/lib/identity/require-admin");
jest.mock("@/lib/supabase/admin");

const actorId = "10000000-0000-4000-8000-000000000001";
const entryId = "10000000-0000-4000-8000-000000000002";
const category: CatalogDraft = {
  kind: "category",
  values: {
    name: "Garden care",
    slug: "garden-care",
    description: null,
    is_active: false,
    is_primary: false,
    display_order: 4,
    icon: null,
    meta_title: null,
    meta_description: null,
  },
};

function setup() {
  const builder = {
    from: jest.fn().mockReturnThis(),
    select: jest.fn().mockReturnThis(),
    order: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    or: jest.fn().mockReturnThis(),
    not: jest.fn().mockReturnThis(),
    range: jest.fn(),
    rpc: jest.fn(),
  };
  jest
    .mocked(createAdminClient)
    .mockReturnValue(
      builder as unknown as ReturnType<typeof createAdminClient>,
    );
  return builder;
}

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(requireAdmin).mockResolvedValue({ userId: actorId, error: null });
});

it("rejects catalog reads and saves before accessing privileged data for non-admins", async () => {
  jest
    .mocked(requireAdmin)
    .mockResolvedValue({ userId: null, error: "Denied" });
  await expect(
    getAdminCatalog({ kind: "service", page: 1, query: "", status: "all" }),
  ).resolves.toMatchObject({ error: true });
  await expect(
    getAdminCatalogEntry("category", entryId),
  ).resolves.toMatchObject({ error: true });
  await expect(getAdminCatalogOptions()).resolves.toMatchObject({
    error: true,
  });
  await expect(saveAdminCatalog(category)).resolves.toMatchObject({
    success: false,
  });
  expect(createAdminClient).not.toHaveBeenCalled();
});

it("lists unpublished and legacy unset entries with literal search and bounded paging", async () => {
  const db = setup();
  db.range.mockResolvedValue({
    data: [
      {
        id: entryId,
        name: "Garden care",
        slug: "garden-care",
        description: null,
        is_active: null,
        updated_at: null,
      },
    ],
    count: 16,
    error: null,
  });
  await expect(
    getAdminCatalog({
      kind: "category",
      page: 2,
      query: "100%",
      status: "unpublished",
    }),
  ).resolves.toEqual({
    items: [
      {
        id: entryId,
        name: "Garden care",
        slug: "garden-care",
        description: null,
        is_active: false,
        updatedAt: null,
        parentName: null,
      },
    ],
    total: 16,
    page: 2,
    totalPages: 2,
  });
  expect(db.not).toHaveBeenCalledWith("is_active", "is", true);
  expect(db.or.mock.calls[0][0]).toContain('name.ilike."%100\\\\%%"');
  expect(db.range).toHaveBeenCalledWith(15, 29);
});

it("passes only allowlisted fields and the actual admin account to the atomic save", async () => {
  const db = setup();
  db.rpc.mockResolvedValue({ data: entryId, error: null });
  const input = {
    ...category,
    values: {
      ...category.values,
      name: " Garden care ",
      hidden_value: "Ignored",
    },
  };
  await expect(saveAdminCatalog(input)).resolves.toEqual({
    success: true,
    id: entryId,
  });
  expect(db.rpc).toHaveBeenCalledWith("save_service_catalog_entry", {
    p_kind: "category",
    p_admin_id: actorId,
    p_values: category.values,
    p_id: undefined,
    p_expected_updated_at: undefined,
  });
  expect(revalidatePath).toHaveBeenCalledWith("/admin/services");
  expect(revalidatePath).toHaveBeenCalledWith("/services/browse");
  expect(updateTag).toHaveBeenCalledWith("public-local-search-inventory");
});

it("requires a safe slug and refuses to present an expired edit as saved", async () => {
  const db = setup();
  await expect(
    saveAdminCatalog({
      ...category,
      values: { ...category.values, slug: "Invalid slug" },
    }),
  ).resolves.toMatchObject({
    success: false,
    fieldErrors: { slug: expect.any(String) },
  });
  expect(db.rpc).not.toHaveBeenCalled();
  db.rpc.mockResolvedValue({ data: null, error: null });
  await expect(
    saveAdminCatalog(category, entryId, "2026-12-07T10:00:00Z"),
  ).resolves.toMatchObject({ success: false, stale: true });
  expect(revalidatePath).not.toHaveBeenCalled();
});

it("keeps parent dependency failures clear and leaves discovery caches alone", async () => {
  const db = setup();
  db.rpc.mockResolvedValue({
    data: null,
    error: {
      code: "P0001",
      message:
        "Unpublish active subcategories and services before unpublishing this category.",
    },
  });
  await expect(saveAdminCatalog(category, entryId)).resolves.toEqual({
    success: false,
    error:
      "Unpublish active subcategories and services before unpublishing this category.",
  });
  expect(revalidatePath).not.toHaveBeenCalled();
});

it("preserves unsupported automatic approval data by excluding it from the save payload", async () => {
  const db = setup();
  db.rpc.mockResolvedValue({ data: entryId, error: null });
  const draft = {
    kind: "service",
    values: {
      ...category.values,
      category_id: actorId,
      subcategory_id: null,
      service_type_id: entryId,
      short_description: null,
      requires_site_visit: false,
      keywords: [],
      requirements: {
        min_verification_level: "standard",
        background_check_required: true,
        certification_required: false,
        certification_description: null,
        min_experience_years: 2,
        reference_count_required: 1,
        insurance_required: false,
        review_sla_hours: 24,
        auto_approve_conditions: { shortcut: true },
      },
    },
  } as const;
  await expect(
    saveAdminCatalog(draft as unknown as CatalogDraft),
  ).resolves.toMatchObject({ success: true });
  const input = db.rpc.mock.calls[0][1].p_values;
  expect(input.requirements).not.toHaveProperty("auto_approve_conditions");
  expect(input.requirements).toHaveProperty("review_sla_hours", 24);
});

it("loads a service and both configurations in one versioned read", async () => {
  const types = {
    select: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    maybeSingle: jest.fn().mockResolvedValue({
      data: {
        id: entryId,
        name: "Garden care",
        updated_at: "2026-12-07T10:00:00Z",
        is_active: true,
        requires_site_visit: false,
        keywords: ["gardener"],
        capabilities: {
          is_immutable: true,
          supports_emergency: false,
          emergency_response_sla_minutes: null,
          min_booking_notice_hours: 24,
        },
        requirements: {
          min_verification_level: "standard",
          background_check_required: false,
          certification_required: null,
          insurance_required: true,
        },
      },
      error: null,
    }),
  };
  const bookings = {
    select: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    limit: jest.fn().mockResolvedValue({ data: [], error: null }),
  };
  jest.mocked(createAdminClient).mockReturnValue({
    from: (name: string) => (name === "services" ? types : bookings),
  } as unknown as ReturnType<typeof createAdminClient>);

  await expect(getAdminCatalogEntry("service", entryId)).resolves.toMatchObject(
    {
      entry: {
        id: entryId,
        updatedAt: "2026-12-07T10:00:00Z",
        capabilitiesLocked: true,
        values: {
          capabilities: { min_booking_notice_hours: 24 },
          requirements: {
            min_verification_level: "standard",
            insurance_required: true,
          },
        },
      },
    },
  );
  expect(types.select).toHaveBeenCalledWith(
    expect.stringContaining("capabilities:service_capabilities!"),
  );
  expect(types.select).toHaveBeenCalledWith(
    expect.stringContaining("requirements:service_verification_requirements!"),
  );
});
