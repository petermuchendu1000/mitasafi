import {
  getOwnProviderByUserId,
  getProviderById,
} from "@/lib/services/providers";
import { createClient } from "@/lib/supabase/server";

jest.mock("@/lib/supabase/server");

const providerId = "fixture-provider";
const ownerId = "fixture-owner";
// A category row as the query selects it. `categories` on a provider carries
// the SLUG, which is what getCategoryById and the browse filter both match on;
// the id used to leak out here and ended up printed on the home page as text.
const category = {
  id: "fixture-category",
  slug: "fixture-slug",
  name: "Fixture Category",
  is_active: true,
};
const rootService = {
  is_active: true,
  category_id: category.id,
  subcategory_id: null,
  category,
};
const offers = [
  { id: "published", is_active: true, service: rootService },
  { id: "paused", is_active: false, service: rootService },
  {
    id: "archived",
    is_active: true,
    service: { ...rootService, is_active: false },
  },
  {
    id: "archived-ancestor",
    is_active: true,
    service: {
      ...rootService,
      subcategory_id: "fixture-subcategory",
      subcategory: { is_active: false, category_id: category.id },
    },
  },
];

beforeEach(() => {
  const providerQuery = {
    select: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    single: jest.fn().mockResolvedValue({
      data: { id: providerId, user_id: ownerId, provider_services: offers },
      error: null,
    }),
  };
  // Availability is optional on public and owner provider detail routes.
  const intervalQuery = {
    select: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
  };
  jest.mocked(createClient).mockResolvedValue({
    from: jest.fn((table) =>
      table === "service_providers" ? providerQuery : intervalQuery,
    ),
  } as unknown as Awaited<ReturnType<typeof createClient>>);
});

it("filters direct public profile data even if the provider's cookie can read own offers", async () => {
  const { provider } = await getProviderById(providerId);
  expect(provider?.services).toEqual([offers[0]]);
  expect(provider).toMatchObject({
    categories: [category.slug],
    category_names: [category.name],
    provider_services: [offers[0]],
  });
  // Nothing id-shaped in the field that reaches a reader.
  expect(provider?.categories).not.toContain(category.id);
});

it("keeps unpublished and paused references in the private owner profile", async () => {
  const { provider } = await getOwnProviderByUserId(ownerId);
  expect(provider?.services).toEqual(offers);
});
