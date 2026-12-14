import { render, screen } from "@testing-library/react";
import { createClient } from "@/lib/supabase/server";
import { ServicesFeaturedProviders } from "../ServicesFeaturedProviders";

jest.mock("@/lib/supabase/server", () => ({ createClient: jest.fn() }));

const fixture = {
  id: "2808ab3c-ec48-45d0-a9a6-519c310dba69",
  business_name: "Kijani Plumbing",
  profile_photo_url: null,
  average_rating: 4.8,
  total_reviews: 12,
  primary_location: "Nakuru",
};

function mockResponse(data: (typeof fixture)[] | null, error: unknown = null) {
  const query = {
    select: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    not: jest.fn().mockReturnThis(),
    gt: jest.fn().mockReturnThis(),
    order: jest.fn().mockReturnThis(),
    limit: jest.fn().mockResolvedValue({ data, error }),
  };
  const from = jest.fn().mockReturnValue(query);
  jest
    .mocked(createClient)
    .mockResolvedValue({ from } as unknown as Awaited<
      ReturnType<typeof createClient>
    >);
  return { from, query };
}

it("links to a live verified provider and retains the rating and coverage", async () => {
  const { from, query } = mockResponse([fixture]);

  render(await ServicesFeaturedProviders());

  expect(from).toHaveBeenCalledWith("service_providers");
  expect(query.eq).toHaveBeenCalledWith("is_verified", true);
  expect(query.eq).toHaveBeenCalledWith("account_status", "active");
  expect(screen.getByRole("link", { name: /Kijani Plumbing/ })).toHaveAttribute(
    "href",
    `/services/provider/${fixture.id}`,
  );
  expect(screen.getByText("Nakuru")).toBeInTheDocument();
  expect(
    screen.getByText("Rated 4.8 out of 5 from 12 reviews"),
  ).toBeInTheDocument();
});

it("distinguishes an empty provider result from an unavailable source", async () => {
  mockResponse([]);
  const { rerender } = render(await ServicesFeaturedProviders());

  expect(screen.getByText(/no featured providers/i)).toBeInTheDocument();
  expect(
    screen.getByRole("link", { name: "Browse providers" }),
  ).toHaveAttribute("href", "/services/browse");

  mockResponse(null, { code: "unavailable" });
  rerender(await ServicesFeaturedProviders());

  expect(
    screen.getByText(/featured providers are unavailable/i),
  ).toBeInTheDocument();
  expect(screen.queryByText(/no featured providers/i)).not.toBeInTheDocument();
});
