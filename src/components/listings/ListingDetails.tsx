/**
 * Listing Details Component
 *
 * Displays property details including:
 * - Key specs (beds, baths, size, floor)
 * - Description
 * - Amenities by category
 * - Utilities & Infrastructure
 * - Security features
 * - House policies
 *
 * Theme: 70% Teal, 30% Orange
 */

"use client";

import { useState } from "react";
import {
  Bed,
  Bath,
  Square,
  Calendar,
  Check,
  Sofa,
  Sparkles,
  ChevronDown,
  ChevronUp,
  Home,
  Layers,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { isResidentialLand, normalizeListingIntent } from "@/lib/listings/intent";
import { AMENITY_CATEGORIES } from "@/app/dashboard/landlord/listings/new/types";
import type {
  Listing,
  SecurityFeatures,
  Utilities,
} from "@/lib/listings/types";

interface ListingDetailsProps {
  listing: Listing;
  className?: string;
}

// Property type labels
const PROPERTY_TYPE_LABELS: Record<Listing["property_type"], string> = {
  bedsitter: "Bedsitter",
  studio: "Studio",
  apartment: "Apartment",
  house: "House",
  townhouse: "Townhouse",
  maisonette: "Maisonette",
  villa: "Villa",
  land: "Land",
};

// Condition labels
const CONDITION_LABELS: Record<
  NonNullable<Listing["condition"]>,
  { label: string; color: string }
> = {
  excellent: { label: "Excellent", color: "text-success-600 bg-success-50" },
  good: { label: "Good", color: "text-brand-600 bg-brand-50" },
  fair: { label: "Fair", color: "text-warning-600 bg-warning-50" },
  needs_work: { label: "Needs Work", color: "text-error-600 bg-error-50" },
};

// Furnishing labels
const FURNISHING_LABELS: Record<
  Listing["furnishing"],
  { label: string; icon: typeof Sofa }
> = {
  unfurnished: { label: "Unfurnished", icon: Home },
  semi_furnished: { label: "Semi-Furnished", icon: Sofa },
  fully_furnished: { label: "Fully Furnished", icon: Sparkles },
};

// Amenity display config
const AMENITY_LABELS: Record<string, { label: string; category: string }> = {
  // Water & Power
  water_24_7: { label: "24/7 Water Supply", category: "utilities" },
  water_tank: { label: "Water Tank", category: "utilities" },
  borehole: { label: "Borehole", category: "utilities" },
  generator: { label: "Backup Generator", category: "utilities" },
  solar: { label: "Solar Power", category: "utilities" },
  prepaid_meter: { label: "Prepaid Meter", category: "utilities" },
  // Security
  perimeter_wall: { label: "Perimeter Wall", category: "security" },
  security_guard: { label: "Security Guard", category: "security" },
  cctv: { label: "CCTV Cameras", category: "security" },
  electric_fence: { label: "Electric Fence", category: "security" },
  controlled_gate: { label: "Controlled Gate", category: "security" },
  intercom: { label: "Intercom", category: "security" },
  caretaker: { label: "Caretaker On-site", category: "security" },
  // Indoor
  hot_water: { label: "Hot Water", category: "indoor" },
  bathtub: { label: "Bathtub", category: "indoor" },
  built_in_wardrobes: { label: "Built-in Wardrobes", category: "indoor" },
  walk_in_closet: { label: "Walk-in Closet", category: "indoor" },
  air_conditioning: { label: "Air Conditioning", category: "indoor" },
  ceiling_fans: { label: "Ceiling Fans", category: "indoor" },
  fireplace: { label: "Fireplace", category: "indoor" },
  balcony: { label: "Balcony/Terrace", category: "indoor" },
  tiled_floors: { label: "Tiled Floors", category: "indoor" },
  wooden_floors: { label: "Wooden Floors", category: "indoor" },
  ensuite: { label: "En-suite Bathroom", category: "indoor" },
  guest_toilet: { label: "Guest Toilet", category: "indoor" },
  dsq: { label: "DSQ", category: "indoor" },
  // Kitchen
  gas_allowed: { label: "Gas Cooking", category: "kitchen" },
  gas_piped: { label: "Piped Gas", category: "kitchen" },
  kitchen_cabinets: { label: "Kitchen Cabinets", category: "kitchen" },
  granite_counters: { label: "Granite Counters", category: "kitchen" },
  // Building
  swimming_pool: { label: "Swimming Pool", category: "building" },
  gym: { label: "Gym", category: "building" },
  garden: { label: "Garden", category: "building" },
  playground: { label: "Playground", category: "building" },
  rooftop: { label: "Rooftop Access", category: "building" },
  elevator: { label: "Elevator", category: "building" },
  laundry_room: { label: "Laundry Room", category: "building" },
  storage: { label: "Storage Room", category: "building" },
  bbq_area: { label: "BBQ Area", category: "building" },
  clubhouse: { label: "Clubhouse", category: "building" },
};

/** Lowercase, non-alphanumerics to underscores: "Water tank" -> "water_tank". */
function slugifyAmenity(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");
}

/**
 * id -> label for every amenity the product can store.
 *
 * AMENITY_CATEGORIES is the wizard's own checkbox list, so it is the list of
 * ids that can be written and the wording the landlord ticked. Taking the
 * labels from there rather than keeping a second copy here is what stops the
 * two drifting: AMENITY_LABELS was missing water_included and
 * electricity_kplc, both selectable in the wizard, so they reached a tenant as
 * the raw strings "water_included" and "electricity_kplc".
 *
 * AMENITY_LABELS still contributes, for anything the wizard has dropped since
 * a listing was saved. Where both have an id the wizard wins, because that is
 * the wording on the form.
 */
const AMENITY_LABEL_BY_ID = new Map<string, string>();
for (const [id, config] of Object.entries(AMENITY_LABELS)) {
  AMENITY_LABEL_BY_ID.set(id, config.label);
}
for (const category of Object.values(AMENITY_CATEGORIES)) {
  for (const amenity of category.amenities) {
    AMENITY_LABEL_BY_ID.set(amenity.id, amenity.label);
  }
}

const AMENITY_ID_BY_LABEL = new Map<string, string>();
const AMENITY_ID_BY_SLUG = new Map<string, string>();
for (const [id, label] of AMENITY_LABEL_BY_ID) {
  AMENITY_ID_BY_LABEL.set(label.toLowerCase(), id);
  AMENITY_ID_BY_SLUG.set(slugifyAmenity(label), id);
}

interface ResolvedAmenity {
  id: string;
  label: string;
}

/** "water_included" -> "Water included". Only the first letter is raised, so
 *  an id that is already a word keeps its shape and nothing is invented. */
function humaniseAmenityId(id: string): string {
  const words = id.replace(/_/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * Turn a stored amenity into something a person can read.
 *
 * THE DEFECT THIS FIXES
 *   listings.amenities holds two vocabularies. The wizard writes ids such as
 *   water_24_7; the rows seeded into the database hold the display text
 *   instead, such as "Borehole water". The display map only ever knew the ids,
 *   so the panel dropped every value it could not resolve while the count
 *   beside the heading counted the raw array. That is how a listing came to
 *   report four amenities above the words "No amenities listed".
 *
 *   The two other places in this file that read a stored code already get this
 *   right: the ISP list and the payment methods both fall back to the raw
 *   value rather than dropping it. Amenities was the one that did not.
 *
 * THE LOOKUPS SETTLE IDENTITY, NOT WORDING
 *   Four of them, all exact: the value as an id, its slug as an id, its label
 *   without regard to case, and its slug against the slugged labels. They
 *   decide whether two stored values are the same thing, so "Borehole" on one
 *   listing and "borehole" on another do not appear as two rows on a third.
 *
 *   What is printed is a separate question. A value stored as an id has no
 *   wording of its own, so it is shown by its label. A value stored as text
 *   already has wording and keeps it: rewriting "Gym" to "Gym/Fitness Center"
 *   or "Balcony" to "Balcony/Terrace" because a map happens to spell it that
 *   way replaces what a landlord wrote with something longer and no truer.
 *   Only a value that looks like an id and is not one gets reworded, into
 *   spaced words, so a tenant is never shown an underscore.
 *
 *   Nothing is dropped and nothing is guessed at: "Lift" stays "Lift" rather
 *   than becoming "Elevator".
 */
function resolveAmenity(value: string): ResolvedAmenity | null {
  const trimmed = value.trim();
  if (!trimmed) return null;

  const slug = slugifyAmenity(trimmed);
  const id =
    (AMENITY_LABEL_BY_ID.has(trimmed) ? trimmed : undefined) ??
    (AMENITY_LABEL_BY_ID.has(slug) ? slug : undefined) ??
    AMENITY_ID_BY_LABEL.get(trimmed.toLowerCase()) ??
    AMENITY_ID_BY_SLUG.get(slug);

  // Stored as an id, exactly. That is a checkbox the landlord ticked, so the
  // wording on the form is the wording to show.
  if (AMENITY_LABEL_BY_ID.has(trimmed)) {
    return { id: trimmed, label: AMENITY_LABEL_BY_ID.get(trimmed)! };
  }

  const looksLikeAnId = /^[a-z0-9]+(_[a-z0-9]+)+$/.test(trimmed);
  return {
    id: id ?? slug ?? trimmed,
    label: looksLikeAnId ? humaniseAmenityId(trimmed) : trimmed,
  };
}

// Security feature labels
const SECURITY_GUARD_LABELS: Record<
  NonNullable<SecurityFeatures["guard"]>,
  string
> = {
  none: "No Security Guard",
  daytime: "Daytime Security",
  "24_hour": "24-Hour Security",
};

const CCTV_LABELS: Record<NonNullable<SecurityFeatures["cctv"]>, string> = {
  none: "No CCTV",
  entry_only: "CCTV at Entry Points",
  full: "Full CCTV Coverage",
};

const ACCESS_LABELS: Record<
  NonNullable<SecurityFeatures["access_control"]>,
  string
> = {
  none: "No Access Control",
  key_only: "Key Access",
  card: "Card Access",
  biometric: "Biometric Access",
};

// Utility labels
const WATER_LABELS: Record<NonNullable<Utilities["water"]>, string> = {
  "24_7": "24/7 Water Supply",
  rationed: "Rationed Water",
  tank_backup: "Tank Backup",
};

const BACKUP_POWER_LABELS: Record<
  NonNullable<Utilities["backup_power"]>,
  string
> = {
  none: "No Backup Power",
  common_areas: "Generator (Common Areas)",
  full: "Full Backup Power",
};

// Policy labels
const PET_POLICY_LABELS: Record<
  Listing["pet_policy"],
  { label: string; color: string }
> = {
  not_allowed: { label: "No Pets", color: "text-error-600" },
  small_only: { label: "Small Pets Only", color: "text-warning-600" },
  all_allowed: { label: "Pets Welcome", color: "text-success-600" },
  case_by_case: { label: "Ask Landlord", color: "text-brand-600" },
};

const SMOKING_POLICY_LABELS: Record<
  Listing["smoking_policy"],
  { label: string; color: string }
> = {
  not_allowed: { label: "No Smoking", color: "text-error-600" },
  balcony_only: { label: "Balcony Only", color: "text-warning-600" },
  allowed: { label: "Smoking Allowed", color: "text-success-600" },
};

const LEASE_TERM_LABELS: Record<Listing["lease_term"], string> = {
  monthly: "Month-to-Month",
  fixed: "Fixed Term",
  flexible: "Flexible",
};

const PARKING_LABELS: Record<Listing["parking"], string> = {
  none: "No Parking",
  covered: "Covered Parking",
  open: "Open Parking",
  garage: "Garage Parking",
};

// Payment method labels
const PAYMENT_METHOD_LABELS: Record<string, string> = {
  mpesa: "M-Pesa",
  airtel: "Airtel Money",
  bank: "Bank Transfer",
  cheque: "Cheque",
  cash: "Cash",
};

// ISP labels
const ISP_LABELS: Record<string, string> = {
  safaricom: "Safaricom Fibre",
  zuku: "Zuku",
  jtl: "JTL",
  faiba: "Faiba",
  airtel: "Airtel",
  liquid: "Liquid Telecom",
  starlink: "Starlink",
};

export function ListingDetails({ listing, className }: ListingDetailsProps) {
  const [showFullDescription, setShowFullDescription] = useState(false);
  const isSale = normalizeListingIntent(listing.intent) === "sale";
  const isLand = isResidentialLand(listing);

  // Every stored amenity, readable and deduplicated. Nothing is dropped.
  const amenities: ResolvedAmenity[] = [];
  const seenAmenities = new Set<string>();
  for (const raw of listing.amenities ?? []) {
    if (typeof raw !== "string") continue;
    const resolved = resolveAmenity(raw);
    if (!resolved || seenAmenities.has(resolved.id)) continue;
    seenAmenities.add(resolved.id);
    amenities.push(resolved);
  }

  /**
   * What is actually connected, as a list of plain statements.
   *
   * Only what is there. The four rows this replaced each printed a heading and
   * then "Not specified" when the landlord had left the field empty, so a
   * sparse listing spent half a screen saying nothing. A fact that is absent
   * is not a fact worth a row.
   */
  const utilities: string[] = [];
  if (listing.utilities.water)
    utilities.push(WATER_LABELS[listing.utilities.water]);
  if (listing.utilities.has_storage) utilities.push("Water tank");
  if (
    listing.utilities.backup_power &&
    listing.utilities.backup_power !== "none"
  )
    utilities.push(BACKUP_POWER_LABELS[listing.utilities.backup_power]);
  if (listing.utilities.internet_ready) {
    const isps = (listing.utilities.isps ?? [])
      .map((isp) => ISP_LABELS[isp])
      .filter(Boolean);
    // The raw code is dropped here rather than printed: "Available: other"
    // tells a tenant nothing, where the plain "Fibre ready" does.
    utilities.push(
      isps.length ? `Fibre ready (${isps.join(", ")})` : "Fibre ready",
    );
  }
  if (listing.parking !== "none") {
    utilities.push(
      listing.parking_spaces > 0
        ? `${PARKING_LABELS[listing.parking]} (${listing.parking_spaces})`
        : PARKING_LABELS[listing.parking],
    );
  }
  if (listing.service_charge && listing.service_charge > 0)
    utilities.push("Service charge");

  /** Same rule: only the measures that are in place. */
  const security: string[] = [];
  const guard = listing.security_features.guard;
  if (guard && guard !== "none") security.push(SECURITY_GUARD_LABELS[guard]);
  const cctv = listing.security_features.cctv;
  if (cctv && cctv !== "none") security.push(CCTV_LABELS[cctv]);
  const access = listing.security_features.access_control;
  if (access && access !== "none") security.push(ACCESS_LABELS[access]);

  // Guarded, because these are read straight off a column. An unexpected value
  // used to be an unguarded property access on a label map, which throws and
  // takes the whole listing page down rather than losing one row of it.
  const petPolicy = PET_POLICY_LABELS[listing.pet_policy];
  const smokingPolicy = SMOKING_POLICY_LABELS[listing.smoking_policy];
  const paymentMethods = (listing.payment_methods ?? [])
    .map((m) => PAYMENT_METHOD_LABELS[m] || m)
    .join(", ");

  const FurnishingIcon = FURNISHING_LABELS[listing.furnishing]?.icon || Sofa;
  const furnishing = FURNISHING_LABELS[listing.furnishing]?.label;
  const condition =
    listing.condition && CONDITION_LABELS[listing.condition]?.label;
  const description = listing.description || "";

  return (
    <div className={cn("space-y-5", className)}>
      {/* Key Specs */}
      <ul data-part="specs" aria-label="Property features" role="list">
        {listing.bedrooms > 0 && (
          <li data-part="spec">
            <Bed size={19} aria-hidden="true" /> {listing.bedrooms}{" "}
            {listing.bedrooms === 1 ? "bedroom" : "bedrooms"}
          </li>
        )}
        {!isLand && (
          <li data-part="spec">
            <Bath size={19} aria-hidden="true" /> {listing.bathrooms}{" "}
            {listing.bathrooms === 1 ? "bathroom" : "bathrooms"}
          </li>
        )}
        {isLand && listing.plot_size_acres != null && (
          <li data-part="spec">
            <Square size={19} aria-hidden="true" />{" "}
            {listing.plot_size_acres.toLocaleString("en-KE")} acres
          </li>
        )}
        {listing.size_sqft && (
          <li data-part="spec">
            <Square size={19} aria-hidden="true" />{" "}
            {listing.size_sqft.toLocaleString("en-KE")}{" "}
            {listing.size_unit === "sqm" ? "m²" : "sq ft"}
          </li>
        )}
        {listing.floor_level && (
          <li data-part="spec">
            <Layers size={19} aria-hidden="true" /> Floor {listing.floor_level}
          </li>
        )}
      </ul>

      {/* Quick Info Pills */}
      <div data-part="facts">
        <span>
          <Home size={15} aria-hidden="true" />{" "}
          {PROPERTY_TYPE_LABELS[listing.property_type] ?? listing.property_type}
        </span>
        {furnishing && !isLand && (
          <span>
            <FurnishingIcon size={15} aria-hidden="true" /> {furnishing}
          </span>
        )}
        {condition && !isLand && (
          <span>
            <Sparkles size={15} aria-hidden="true" /> {condition}
          </span>
        )}
        {listing.year_built && (
          <span>
            <Calendar className="w-3.5 h-3.5" />
            Built {listing.year_built}
          </span>
        )}
      </div>

      {/* Description */}
      <div>
        <h2 className="mb-2">About this property</h2>
        <div
          data-part="description"
          className={cn(
            "text-gray-600 text-sm leading-relaxed whitespace-pre-line",
            !showFullDescription && description.length > 400 && "line-clamp-4",
          )}
        >
          {description || "No description provided."}
        </div>
        {description.length > 400 && (
          <button
            type="button"
            aria-expanded={showFullDescription}
            onClick={() => setShowFullDescription(!showFullDescription)}
            className="text-brand-600 hover:text-brand-700 font-medium text-sm mt-2 inline-flex items-center min-h-[44px] gap-1"
          >
            {showFullDescription ? (
              <>
                Show less <ChevronUp className="w-4 h-4" />
              </>
            ) : (
              <>
                Read more <ChevronDown className="w-4 h-4" />
              </>
            )}
          </button>
        )}
      </div>

      {/* What this place offers */}
      <section data-part="offers">
        <h2>What this place offers</h2>
        {amenities.length > 0 ? (
          <ul data-part="checks" role="list">
            {amenities.map((amenity) => (
              <li key={amenity.id}>
                <Check size={16} aria-hidden="true" />
                {amenity.label}
              </li>
            ))}
          </ul>
        ) : (
          <p data-part="nothing">No amenities listed</p>
        )}
      </section>

      {utilities.length > 0 && (
        <section data-part="offers">
          <h2>Utilities connected</h2>
          <ul data-part="checks" role="list">
            {utilities.map((utility) => (
              <li key={utility}>
                <Check size={16} aria-hidden="true" />
                {utility}
              </li>
            ))}
          </ul>
        </section>
      )}

      {security.length > 0 && (
        <section data-part="offers">
          <h2>Security</h2>
          <ul data-part="checks" role="list">
            {security.map((feature) => (
              <li key={feature}>
                <Check size={16} aria-hidden="true" />
                {feature}
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* House rules belong to rentals, not a property purchase. */}
      {!isSale && (
      <section data-part="offers">
        <h2>House rules</h2>
        <dl data-part="rules">
          {petPolicy && (
            <div>
              <dt>Pets</dt>
              <dd className={petPolicy.color}>{petPolicy.label}</dd>
            </div>
          )}
          {smokingPolicy && (
            <div>
              <dt>Smoking</dt>
              <dd className={smokingPolicy.color}>{smokingPolicy.label}</dd>
            </div>
          )}
          <div>
            <dt>Lease</dt>
            <dd>
              {LEASE_TERM_LABELS[listing.lease_term] ?? "Not specified"}
              {listing.min_lease_months > 1 &&
                `, min ${listing.min_lease_months} months`}
            </dd>
          </div>
          {paymentMethods && (
            <div>
              <dt>Pay by</dt>
              <dd>{paymentMethods}</dd>
            </div>
          )}
        </dl>
      </section>
      )}
    </div>
  );
}

export default ListingDetails;
