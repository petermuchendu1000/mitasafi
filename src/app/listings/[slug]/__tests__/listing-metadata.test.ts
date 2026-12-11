/** @jest-environment node */

import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { siteUrl } from "@/lib/site/urls";
import type { Database } from "@/types/database";
import { generateMetadata } from "../page";

jest.mock("@/lib/supabase/server", () => ({ createClient: jest.fn() }));
jest.mock("@/components/landing/home-font", () => ({ homeFont: {} }));
jest.mock("../ListingDetailClient", () => ({
  ListingDetailClient: () => null,
}));

const id = "1ec79185-52ef-402c-a6e7-f7b86cde7cd4";
const canonical = "2br-apartment-kilimani-1ec7918552ef402ca6e7f7b86cde7cd4";
const listing = {
  id,
  status: "active",
  title: "Two-bedroom apartment",
  description: "Sunny sitting room and a covered balcony.",
  area: "Kilimani",
  city: "Nairobi",
  bedrooms: 2,
  property_type: "apartment",
  rent_amount: 28000,
  currency: "KES",
  cover_photo: null,
};

function stubPublicQuery(body: unknown, status = 200) {
  const requests: URL[] = [];
  jest.mocked(createClient).mockResolvedValue(
    createSupabaseClient<Database>("https://database.example.test", "anon", {
      global: {
        fetch: async (input) => {
          requests.push(new URL(input.toString()));
          return Response.json(body, { status });
        },
      },
    }),
  );
  return requests;
}

const readMetadata = (slug: string) =>
  generateMetadata({ params: Promise.resolve({ slug }) });

it("uses the exact listing ID for the canonical path and declares it in metadata", async () => {
  const requests = stubPublicQuery([listing]);
  await expect(readMetadata(canonical)).resolves.toMatchObject({
    alternates: { canonical: siteUrl(`/listings/${canonical}`) },
  });
  expect(requests[0].searchParams.get("id")).toBe(`eq.${id}`);
});

it("keeps old prefixes readable and points live listings to their exact canonical URL", async () => {
  const requests = stubPublicQuery([listing]);
  await expect(
    readMetadata("2br-apartment-kilimani-1ec79185"),
  ).resolves.toMatchObject({
    alternates: { canonical: siteUrl(`/listings/${canonical}`) },
  });
  expect(requests[0].searchParams.getAll("id")).toEqual([
    "gte.1ec79185-0000-0000-0000-000000000000",
    "lte.1ec79185-ffff-ffff-ffff-ffffffffffff",
  ]);
  expect(requests[0].searchParams.get("order")).toBe("id.asc");
});

it.each(["paused", "rented", "archived"])(
  "marks a visible %s rental as noindex",
  async (status) => {
    const requests = stubPublicQuery([{ ...listing, status }]);
    const metadata = await readMetadata(canonical);
    expect(metadata.robots).toEqual({ index: false, follow: true });
    expect(metadata.alternates).toBeUndefined();
    expect(requests[0].searchParams.get("status")).toBe(
      "in.(active,rented,paused,archived)",
    );
  },
);

it("surfaces database errors without classifying an unknown listing as unavailable", async () => {
  stubPublicQuery({ message: "Fixture database unavailable" }, 503);
  await expect(readMetadata(canonical)).rejects.toThrow(
    "Could not read listing metadata",
  );
});
