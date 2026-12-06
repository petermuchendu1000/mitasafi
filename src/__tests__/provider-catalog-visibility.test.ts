import {
  getOwnProviderByUserId,
  getProviderById,
} from "@/lib/services/providers";
import { createClient } from "@/lib/supabase/server";

jest.mock("@/lib/supabase/server");

const providerId = "fixture-provider";
const ownerId = "fixture-owner";
const category = { id: "fixture-category", is_active: true };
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
    categories: [category.id],
    provider_services: [offers[0]],
  });
});

it("keeps unpublished and paused references in the private owner profile", async () => {
  const { provider } = await getOwnProviderByUserId(ownerId);
  expect(provider?.services).toEqual(offers);
});
