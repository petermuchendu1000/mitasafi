/**
 * The video tour marker on a browse card.
 *
 * WHY THIS TEST EXISTS. The badge was first written into PropertyCard, which no
 * page renders: it is reachable only from its own test file. The browse grid
 * goes through ListingsGrid -> shared/ListingCard. So seven listings on
 * production carried a tour, the filter returned them and the ranking put them
 * first, and a tenant scrolling the results could not tell which of them had a
 * video until they opened one. Rendering is the only thing that proves a badge
 * is in the component people actually see.
 */

import { render, screen } from "@testing-library/react";
import { ListingCard } from "../ListingCard";
import type { ListingCardData } from "../listing-types";

function listing(over: Partial<ListingCardData> = {}): ListingCardData {
  return {
    id: "11111111-1111-1111-1111-111111111111",
    title: "Two bedroom in Parklands, Abdi Heights",
    slug: "2br-parklands",
    property_type: "apartment",
    area: "Parklands",
    city: "Nairobi",
    rent_amount: 68000,
    currency: "KES",
    status: "active",
    bedrooms: 2,
    bathrooms: 1,
    size_sqft: null,
    listing_category: "residential",
    commercial_type: null,
    size_sqm: null,
    workstation_capacity: null,
    building_grade: null,
    seating_capacity: null,
    frontage_width_m: null,
    clear_height_m: null,
    loading_docks: null,
    parking_spaces_count: null,
    room_count: null,
    plot_size_acres: null,
    cover_photo: null,
    views_count: 0,
    inquiries_count: 0,
    created_at: "2026-12-01T00:00:00Z",
    published_at: "2026-12-01T00:00:00Z",
    ...over,
  };
}

describe("ListingCard video tour marker", () => {
  it("shows the marker on an active listing that has a tour", () => {
    render(
      <ListingCard listing={listing({ has_tour: true })} variant="public" />,
    );
    expect(screen.getByText("Video tour")).toBeInTheDocument();
  });

  it("shows nothing when the listing has no tour", () => {
    render(
      <ListingCard listing={listing({ has_tour: false })} variant="public" />,
    );
    expect(screen.queryByText("Video tour")).not.toBeInTheDocument();
  });

  it("shows nothing when has_tour is absent altogether", () => {
    render(<ListingCard listing={listing()} variant="public" />);
    expect(screen.queryByText("Video tour")).not.toBeInTheDocument();
  });

  it("stays out of the way on a rented listing, where the overlay is the message", () => {
    render(
      <ListingCard
        listing={listing({ has_tour: true, status: "rented" })}
        variant="public"
      />,
    );
    expect(screen.queryByText("Video tour")).not.toBeInTheDocument();
    expect(screen.getByText("Rented Out")).toBeInTheDocument();
  });

  it("claims only that a video exists, never that it is verified or unedited", () => {
    const { container } = render(
      <ListingCard listing={listing({ has_tour: true })} variant="public" />,
    );
    const text = container.textContent ?? "";
    expect(text).not.toMatch(/unedited/i);
    expect(text).not.toMatch(/authentic/i);
    expect(text).not.toMatch(/recorded in/i);
  });
});
