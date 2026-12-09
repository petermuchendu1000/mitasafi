/**
 * @jest-environment jsdom
 */

/**
 * What a tenant is told about a property, and whether they have to tap for it.
 *
 * THE DEFECT THIS GUARDS
 *   listings.amenities holds two vocabularies. The listing wizard writes ids
 *   such as water_24_7; the rows seeded into the database hold display text
 *   instead, such as "Borehole water". The display map only ever knew the ids,
 *   so the panel dropped every value it could not resolve while the count
 *   beside the heading counted the raw array. A listing reported four
 *   amenities above the words "No amenities listed".
 *
 *   It was quiet because both vocabularies are string[], and because the few
 *   listings that do hold ids rendered perfectly.
 *
 * THE FIXTURE IS THE REAL VOCABULARY
 *   PRODUCTION_AMENITIES is every distinct value in the column on production,
 *   read with a grouped count. A test written against invented values would
 *   have passed before the fix as readily as after, which is how this shipped.
 *
 * THE LAYOUT
 *   Four accordions became four open sections, each row one plain fact. There
 *   is nothing to expand, so the assertions are about what is on the page, and
 *   a section with nothing in it is not drawn at all.
 */

import { render, screen, within } from "@testing-library/react";
import { ListingDetails } from "../ListingDetails";
import type { Listing } from "@/lib/listings/types";

/**
 * Every distinct amenity value on production, most common first.
 *
 * Fourteen are display text with no id behind them, nine resolve to a known id
 * by their label or their slug, and seven are already ids.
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

/** The rows of a named section, as the text a person reads. */
function rowsOf(heading: string): string[] {
  const section = screen.getByRole("heading", { name: heading }).parentElement!;
  return Array.from(section.querySelectorAll('[data-part="checks"] > li')).map(
    (li) => li.textContent!.trim(),
  );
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

    expect(rowsOf("What this place offers")).toEqual(stored);
    expect(screen.queryByText("No amenities listed")).toBeNull();
  });
});

describe("amenities stored as ids", () => {
  it("are shown by their label", () => {
    render(
      <ListingDetails
        listing={listing({ amenities: ["water_24_7", "cctv", "hot_water"] })}
      />,
    );

    expect(rowsOf("What this place offers")).toEqual([
      "24/7 Water Supply",
      "CCTV Cameras",
      "Hot Water (Shower)",
    ]);
  });

  it("are labelled even when only the wizard knows them", () => {
    // water_included and electricity_kplc are selectable in the wizard and
    // were absent from this component's own map. They used to be dropped, and
    // then for one commit they reached a tenant as raw snake_case.
    render(
      <ListingDetails
        listing={listing({
          amenities: ["water_included", "electricity_kplc"],
        })}
      />,
    );

    expect(rowsOf("What this place offers")).toEqual([
      "Water Included in Rent",
      "Electricity (KPLC)",
    ]);
  });

  it("never shows an underscore to a tenant, whatever is stored", () => {
    render(
      <ListingDetails
        listing={listing({ amenities: ["some_future_amenity"] })}
      />,
    );

    // Not a known id anywhere, so it is made readable rather than printed raw.
    expect(rowsOf("What this place offers")).toEqual(["Some future amenity"]);
  });
});

describe("display text that names something the product knows", () => {
  it("keeps the wording the landlord wrote", () => {
    render(
      <ListingDetails
        listing={listing({
          amenities: ["Backup generator", "Swimming pool", "Balcony"],
        })}
      />,
    );

    // Each is recognised, which is what makes a duplicate collapse below, and
    // each keeps the wording the landlord wrote. `generator` is labelled
    // "Backup Generator" and `balcony` "Balcony/Terrace", and neither label
    // replaces the text that is already on the listing.
    expect(rowsOf("What this place offers")).toEqual([
      "Backup generator",
      "Swimming pool",
      "Balcony",
    ]);
  });

  it("is not guessed at when nothing matches exactly", () => {
    render(<ListingDetails listing={listing({ amenities: ["Lift"] })} />);

    // There is an `elevator`: "Elevator". Printing what the landlord wrote
    // beats deciding they meant something else.
    expect(rowsOf("What this place offers")).toEqual(["Lift"]);
  });

  it("shows one row when both spellings of the same thing are stored", () => {
    render(
      <ListingDetails
        listing={listing({ amenities: ["Borehole", "borehole"] })}
      />,
    );

    expect(rowsOf("What this place offers")).toEqual(["Borehole"]);
  });
});

describe("every value on production", () => {
  it("reaches the page", () => {
    render(
      <ListingDetails listing={listing({ amenities: PRODUCTION_AMENITIES })} />,
    );
    const rows = rowsOf("What this place offers");

    // Two pairs collapse to one row each: "Borehole"/"borehole" and
    // "Balcony"/"balcony". Nothing else is dropped.
    expect(rows).toHaveLength(PRODUCTION_AMENITIES.length - 2);

    // One from each of the three kinds, so a regression in any of them fails:
    // text that matches nothing, text that matches a known id, and an id.
    expect(rows).toContain("Shared drying area");
    expect(rows).toContain("Tiled floors");
    expect(rows).toContain("24/7 Water Supply");
  });

  it("is still honest about a listing with none", () => {
    render(<ListingDetails listing={listing({ amenities: [] })} />);

    expect(screen.getByText("No amenities listed")).toBeInTheDocument();
  });

  it("survives a null column and a non-string in the array", () => {
    const { unmount } = render(
      <ListingDetails listing={listing({ amenities: null })} />,
    );
    expect(screen.getByText("No amenities listed")).toBeInTheDocument();
    unmount();

    render(
      <ListingDetails
        listing={listing({
          amenities: ["Gym", null, "", "   "] as unknown as string[],
        })}
      />,
    );
    expect(rowsOf("What this place offers")).toEqual(["Gym"]);
  });
});

describe("utilities connected", () => {
  it("lists what is there and nothing else", () => {
    render(
      <ListingDetails
        listing={listing({
          utilities: {
            water: "24_7",
            has_storage: true,
            backup_power: "full",
            internet_ready: true,
            isps: ["safaricom", "other"],
          },
          parking: "covered",
          parking_spaces: 2,
          service_charge: 5000,
        })}
      />,
    );

    expect(rowsOf("Utilities connected")).toEqual([
      "24/7 Water Supply",
      "Water tank",
      "Full Backup Power",
      // "other" is dropped rather than printed: it tells a tenant nothing.
      "Fibre ready (Safaricom Fibre)",
      "Covered Parking (2)",
      "Service charge",
    ]);
  });

  it("is not drawn at all when nothing is connected", () => {
    render(<ListingDetails listing={listing()} />);

    // The old version printed four headings and "Not specified" under each.
    expect(
      screen.queryByRole("heading", { name: "Utilities connected" }),
    ).toBeNull();
    expect(screen.queryByText("Not specified")).toBeNull();
  });

  it("says Fibre ready with no provider rather than an empty bracket", () => {
    render(
      <ListingDetails
        listing={listing({ utilities: { internet_ready: true, isps: [] } })}
      />,
    );

    expect(rowsOf("Utilities connected")).toEqual(["Fibre ready"]);
  });
});

describe("security", () => {
  it("lists only the measures in place", () => {
    render(
      <ListingDetails
        listing={listing({
          security_features: {
            guard: "24_hour",
            cctv: "none",
            access_control: "biometric",
          },
        })}
      />,
    );

    // cctv is "none", so no row claims there is no CCTV.
    expect(rowsOf("Security")).toEqual([
      "24-Hour Security",
      "Biometric Access",
    ]);
  });

  it("is not drawn when there are none", () => {
    render(<ListingDetails listing={listing()} />);

    expect(screen.queryByRole("heading", { name: "Security" })).toBeNull();
  });
});

describe("house rules", () => {
  it("answers the questions a tenant has", () => {
    render(
      <ListingDetails
        listing={listing({
          pet_policy: "small_only",
          smoking_policy: "balcony_only",
          lease_term: "fixed",
          min_lease_months: 12,
          payment_methods: ["mpesa", "bank"],
        })}
      />,
    );
    const rules = screen
      .getByRole("heading", { name: "House rules" })
      .parentElement!.querySelector('[data-part="rules"]')!;

    expect(
      within(rules as HTMLElement).getByText("Small Pets Only"),
    ).toBeInTheDocument();
    expect(
      within(rules as HTMLElement).getByText("Balcony Only"),
    ).toBeInTheDocument();
    expect(
      within(rules as HTMLElement).getByText("Fixed Term, min 12 months"),
    ).toBeInTheDocument();
    expect(
      within(rules as HTMLElement).getByText("M-Pesa, Bank Transfer"),
    ).toBeInTheDocument();
  });

  it("loses one row rather than the page when a policy is unrecognised", () => {
    // These are read straight off columns. An unguarded lookup on the label
    // map threw, which takes the whole listing page down.
    expect(() =>
      render(
        <ListingDetails
          listing={listing({
            pet_policy: "unknown" as Listing["pet_policy"],
            smoking_policy: null as unknown as Listing["smoking_policy"],
            lease_term: "weird" as Listing["lease_term"],
          })}
        />,
      ),
    ).not.toThrow();

    expect(
      screen.getByRole("heading", { name: "House rules" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Not specified")).toBeInTheDocument();
  });
});

describe("the sections on arrival", () => {
  it("need no tap to be read", () => {
    render(
      <ListingDetails
        listing={listing({
          amenities: ["Gym"],
          utilities: { water: "24_7" },
          security_features: { guard: "daytime" },
        })}
      />,
    );

    for (const heading of [
      "What this place offers",
      "Utilities connected",
      "Security",
      "House rules",
    ]) {
      expect(screen.getByRole("heading", { name: heading })).toBeVisible();
    }
    // Nothing in these sections is behind a disclosure control any more. The
    // only one left on the page belongs to the description.
    expect(screen.queryAllByRole("button", { expanded: true })).toHaveLength(0);
    expect(screen.queryAllByRole("button", { expanded: false })).toHaveLength(
      0,
    );
  });
});
