import { getServicesByCategoryIds } from "@/lib/data/services";
import { createClient } from "@/lib/supabase/client";

jest.mock("@/lib/supabase/client", () => ({ createClient: jest.fn() }));

it("reads the current published hierarchy for the provider wizard", async () => {
  const published = {
    id: "fixture-service",
    name: "Fixture appliance maintenance",
    slug: "fixture-appliance-maintenance",
    description: null,
    category_id: "fixture-category",
    category_name: "Fixture repairs",
    category_slug: "fixture-repairs",
    subcategory_id: null,
    subcategory_name: null,
    subcategory_slug: null,
    full_path: "fixture-repairs//fixture-appliance-maintenance",
  };
  const query = {
    select: jest.fn().mockReturnThis(),
    in: jest.fn().mockReturnThis(),
    order: jest.fn(),
  };
  query.order
    .mockReturnValueOnce(query)
    .mockResolvedValueOnce({ data: [published], error: null });
  const from = jest.fn().mockReturnValue(query);
  jest.mocked(createClient).mockReturnValue({
    from,
  } as unknown as ReturnType<typeof createClient>);

  const { data, error } = await getServicesByCategoryIds([published.category_id]);
  expect(error).toBeNull();
  expect(data).toEqual([
    {
      ...published,
      subcategory_id: "",
      subcategory_name: "",
      subcategory_slug: "",
    },
  ]);
  expect(from).toHaveBeenCalledWith("service_catalog_public");
  expect(query.in).toHaveBeenCalledWith("category_id", [published.category_id]);
});
