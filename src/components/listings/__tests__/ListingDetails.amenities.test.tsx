/**
 * @jest-environment jsdom
 */

/**
 * What the amenities panel shows, and which sections are open on arrival.
 *
 * THE DEFECT THIS GUARDS
 *   listings.amenities holds two vocabularies. The listing wizard's checkbox
 *   list writes ids such as water_24_7; most rows hold the display text
 *   instead, such as "Borehole water". AMENITY_LABELS only ever knew the ids.
 *   The grouping silently dropped every value it could not resolve, while the
 *   count beside the heading counted the raw array, so a listing showed "(4)"
 *   above the words "No amenities listed".
 *
 *   It was quiet because the two vocabularies share a type, string[], and
 *   because the seven listings that happen to hold ids rendered perfectly.
 *
 * THE FIXTURE IS THE REAL VOCABULARY
 *   PRODUCTION_AMENITIES below is every distinct value in the amenities column
 *   on production, read with a grouped count. A test written against invented
 *   values would have passed before the fix as easily as after it, which is
 *   exactly how this shipped.
 */

import { fireEvent, render, screen, within } from "@testing-library/react";
import { ListingDetails } from "../ListingDetails";
import type { Listing } from "@/lib/listings/types";

/**
 * Every distinct amenity value on production, most common first.
 *
 * Fourteen of them are display text with no id behind them, nine resolve to a
 * known id by their label or their slug, and seven are already ids.
 */
const PRODUCTION_AMENITIES = [
  "Borehole water",
  "Backup generator",
  "Borehole",
  "Backup tank",
  "Shared drying area",
  "Tiled floors",
  "Balcony",
  "Lift",
  "Shared kitchen",
  "Study room",
  "Water tank",
  "Wi-Fi included",
  "Fitted kitchen",
  "Fitted wardrobes",
  "Gym",
  "Rooftop terrace",
  "Children's play area",
  "Clubhouse",
  "DSQ",
  "Private garden",
  "Swimming pool",
  "balcony",
  "borehole",
  "cctv",
  "hot_water",
  "Own entrance",
  "prepaid_meter",
  "rooftop",
  "Shared compound",
  "water_24_7",
];

function listing(overrides: Partial<Listing> = {}): Listing {
  return {
    id: "l1",
    landlord_id: "u1",
    building_id: null,
    unit_id: null,
    title: "Two bedroom in Kilimani",
    description: "A flat.",
    property_type: "apartment",
    building_name: null,
    address: null,
    area: "Kilimani",
    city: "Nairobi",
    landmarks: null,
    latitude: null,
    longitude: null,
    hide_exact_address: false,
    bedrooms: 2,
    bathrooms: 1,
    size_sqft: null,
    size_unit: null,
    floor_level: null,
    total_floors: null,
    year_built: null,
    condition: null,
    furnishing: "unfurnished",
    amenities: [],
    parking: "none",
    parking_spaces: 0,
    pet_policy: "not_allowed",
    smoking_policy: "not_allowed",
    pets_allowed: false,
    smoking_allowed: false,
    children_allowed: true,
    security_features: {},
    utilities: {},
    photos: [],
    cover_photo: null,
    video_url: null,
    tour_path: null,
    tour_duration_seconds: null,
    tour_size_bytes: null,
    has_tour: null,
    rent_amount: 50000,
    currency: "KES",
    rent_negotiable: false,
    deposit_months: null,
    deposit_amount: null,
    service_charge: null,
    lease_term: "monthly",
    min_lease_months: 1,
    available_from: null,
    available_now: true,
    payment_methods: [],
    rent_includes: null,
    status: "published",
    views_count: 0,
    inquiries_count: 0,
    is_verified: false,
    published_at: null,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

/** The panel belonging to a section, found through its own toggle. */
function panelFor(title: string | RegExp) {
  const toggle = screen.getByRole("button", { name: title });
  const id = toggle.getAttribute("aria-controls")!;
  return document.getElementById(id)!;
}

describe("amenities stored as display text", () => {
  // The case in the report: four values, none of them an id.
  const stored = [
    "Shared drying area",
    "Study room",
    "Own entrance",
    "Shared compound",
  ];

  it("shows them rather than counting them and printing nothing", () => {
    render(<ListingDetails listing={listing({ amenities: stored })} />);
    const panel = panelFor(/Amenities & Features/);

    for (const value of stored) {
      expect(within(panel).getByText(value)).toBeInTheDocument();
    }
    expect(within(panel).queryByText("No amenities listed")).toBeNull();
  });

  it("counts what it shows", () => {
    render(<ListingDetails listing={listing({ amenities: stored })} />);
    const panel = panelFor(/Amenities & Features/);

    // Against the count of chips, not against the literal 4. The defect was a
    // count of 4 over an empty panel, so a test asserting "(4)" passes on the
    // broken code as readily as on the fixed code.
    const chips = panel.querySelectorAll("span.rounded-full");
    expect(chips).toHaveLength(stored.length);
    expect(
      screen.getByRole("button", { name: /Amenities & Features/ }),
    ).toHaveTextContent(`(${chips.length})`);
  });

  it("prints no category heading when there is only one group", () => {
    render(<ListingDetails listing={listing({ amenities: stored })} />);
    const panel = panelFor(/Amenities & Features/);

    // The chips have to be there first, or this passes on an empty panel.
    expect(panel.querySelectorAll("span.rounded-full")).toHaveLength(
      stored.length,
    );
    // The headings are the category keys. A single one over the whole list is
    // noise, so none is drawn.
    for (const category of [
      "utilities",
      "security",
      "indoor",
      "kitchen",
      "building",
    ]) {
      expect(within(panel).queryByText(category)).toBeNull();
    }
  });
});

describe("amenities stored as ids", () => {
  it("still shows their labels, grouped", () => {
    render(
      <ListingDetails
        listing={listing({ amenities: ["water_24_7", "cctv", "hot_water"] })}
      />,
    );
    const panel = panelFor(/Amenities & Features/);

    expect(within(panel).getByText("24/7 Water Supply")).toBeInTheDocument();
    expect(within(panel).getByText("CCTV Cameras")).toBeInTheDocument();
    expect(within(panel).getByText("Hot Water")).toBeInTheDocument();
    // Three categories, so the headings earn their place.
    expect(within(panel).getByText("utilities")).toBeInTheDocument();
    expect(within(panel).getByText("security")).toBeInTheDocument();
    expect(within(panel).getByText("indoor")).toBeInTheDocument();
  });

  it("heads the uncategorised group too, so it is not read as the one above", () => {
    // Without a heading of its own, "Private garden" sits directly under the
    // chips of the last headed group and reads as one of them.
    render(
      <ListingDetails
        listing={listing({ amenities: ["gym", "Private garden"] })}
      />,
    );
    const panel = panelFor(/Amenities & Features/);
    const headings = Array.from(panel.querySelectorAll("h4")).map((h) =>
      h.textContent?.trim(),
    );

    expect(headings).toEqual(["building", "other"]);
  });
});

describe("display text that names something the map knows", () => {
  it("is resolved to the known label, by label or by slug", () => {
    render(
      <ListingDetails
        listing={listing({
          amenities: ["Backup generator", "Swimming pool", "Balcony"],
        })}
      />,
    );
    const panel = panelFor(/Amenities & Features/);

    // "Backup generator" matches the label of `generator`.
    expect(within(panel).getByText("Backup Generator")).toBeInTheDocument();
    // "Swimming pool" slugs to `swimming_pool`, an id.
    expect(within(panel).getByText("Swimming Pool")).toBeInTheDocument();
    // "Balcony" slugs to `balcony`, whose label differs from the stored text.
    expect(within(panel).getByText("Balcony/Terrace")).toBeInTheDocument();
  });

  it("is not guessed at when nothing matches exactly", () => {
    render(<ListingDetails listing={listing({ amenities: ["Lift"] })} />);
    const panel = panelFor(/Amenities & Features/);

    // The map has `elevator`: "Elevator". Printing what the landlord wrote
    // beats deciding they meant something else.
    expect(within(panel).getByText("Lift")).toBeInTheDocument();
    expect(within(panel).queryByText("Elevator")).toBeNull();
  });

  it("shows one chip when both spellings of the same thing are stored", () => {
    render(
      <ListingDetails
        listing={listing({ amenities: ["Borehole", "borehole"] })}
      />,
    );

    expect(screen.getAllByText("Borehole")).toHaveLength(1);
    expect(
      screen.getByRole("button", { name: /Amenities & Features/ }),
    ).toHaveTextContent("(1)");
  });
});

describe("every value on production", () => {
  it("reaches the page, and the count equals the chips", () => {
    render(
      <ListingDetails listing={listing({ amenities: PRODUCTION_AMENITIES })} />,
    );
    const panel = panelFor(/Amenities & Features/);

    // Two pairs collapse into one chip each: "Borehole"/"borehole" and
    // "Balcony"/"balcony". Nothing else is dropped.
    const chips = panel.querySelectorAll("span.rounded-full");
    expect(chips).toHaveLength(PRODUCTION_AMENITIES.length - 2);
    expect(
      screen.getByRole("button", { name: /Amenities & Features/ }),
    ).toHaveTextContent(`(${PRODUCTION_AMENITIES.length - 2})`);

    // A sample from each of the three kinds, so a regression in any one of
    // them fails here.
    expect(within(panel).getByText("Shared drying area")).toBeInTheDocument();
    expect(within(panel).getByText("Tiled Floors")).toBeInTheDocument();
    expect(within(panel).getByText("24/7 Water Supply")).toBeInTheDocument();
  });

  it("is still honest about a listing with none", () => {
    render(<ListingDetails listing={listing({ amenities: [] })} />);
    const panel = panelFor(/Amenities & Features/);

    expect(within(panel).getByText("No amenities listed")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Amenities & Features/ }),
    ).not.toHaveTextContent("(0)");
  });

  it("survives a null column and a non-string in the array", () => {
    const { unmount } = render(
      <ListingDetails listing={listing({ amenities: null })} />,
    );
    expect(
      within(panelFor(/Amenities & Features/)).getByText("No amenities listed"),
    ).toBeInTheDocument();
    unmount();

    render(
      <ListingDetails
        listing={listing({
          amenities: ["Gym", null, "", "   "] as unknown as string[],
        })}
      />,
    );
    expect(
      screen.getByRole("button", { name: /Amenities & Features/ }),
    ).toHaveTextContent("(1)");
  });
});

describe("the sections on arrival", () => {
  it("are all open, so nothing has to be tapped to be read", () => {
    render(<ListingDetails listing={listing({ amenities: ["Gym"] })} />);

    for (const title of [
      /Amenities & Features/,
      /Utilities & Infrastructure/,
      /^Security$/,
      /House Rules & Policies/,
    ]) {
      expect(screen.getByRole("button", { name: title })).toHaveAttribute(
        "aria-expanded",
        "true",
      );
      expect(panelFor(title)).not.toHaveAttribute("hidden");
    }
  });

  it("still fold away", () => {
    render(<ListingDetails listing={listing({ amenities: ["Gym"] })} />);
    const toggle = screen.getByRole("button", { name: /^Security$/ });

    fireEvent.click(toggle);

    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(panelFor(/^Security$/)).toHaveAttribute("hidden");
  });
});
