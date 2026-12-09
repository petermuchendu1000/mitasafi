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

import { useId, useState } from "react";
import {
  Bed,
  Bath,
  Square,
  Calendar,
  Sofa,
  Sparkles,
  ChevronDown,
  ChevronUp,
  Droplets,
  Zap,
  Wifi,
  Shield,
  Car,
  PawPrint,
  Cigarette,
  Clock,
  CreditCard,
  Home,
  Layers,
} from "lucide-react";
import { cn } from "@/lib/utils";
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

/** The category headings, in the order they are shown. */
const AMENITY_CATEGORY_ORDER = [
  "utilities",
  "security",
  "indoor",
  "kitchen",
  "building",
] as const;

/** Lowercase, non-alphanumerics to underscores: "Water tank" -> "water_tank". */
function slugifyAmenity(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");
}

const AMENITY_ID_BY_LABEL = new Map<string, string>();
const AMENITY_ID_BY_SLUG = new Map<string, string>();
for (const [id, config] of Object.entries(AMENITY_LABELS)) {
  AMENITY_ID_BY_LABEL.set(config.label.toLowerCase(), id);
  AMENITY_ID_BY_SLUG.set(slugifyAmenity(config.label), id);
}

interface ResolvedAmenity {
  id: string;
  label: string;
  /** null when the value is not one this file knows a category for. */
  category: string | null;
}

/**
 * Turn a stored amenity into something a person can read.
 *
 * THE DEFECT THIS FIXES
 *   listings.amenities holds two vocabularies. The wizard's checkbox list
 *   writes ids such as water_24_7, and most rows hold the display text
 *   instead, such as "Borehole water". AMENITY_LABELS only ever knew the ids,
 *   and the grouping below dropped every value it did not recognise while the
 *   count beside the heading still counted the raw array. That is how a
 *   listing came to show "(4)" above the words "No amenities listed".
 *
 *   The two other places in this file that read a stored code already get this
 *   right: the ISP list at the Internet row and the payment methods both fall
 *   back to the raw value rather than dropping it. Amenities was the one that
 *   did not.
 *
 * FOUR EXACT LOOKUPS, NO FUZZY MATCHING
 *   the value as an id, its slug as an id, its label case-insensitively, and
 *   its slug against the slugged labels. Anything none of them resolve is
 *   already display text and is shown as written, so nothing is ever dropped.
 *   "Lift" does not become "Elevator", because guessing that is worse than
 *   printing what the landlord typed.
 *
 *   Measured against every distinct value in production: 7 are already ids,
 *   9 more resolve to one, 14 pass through as text, 0 are dropped.
 */
function resolveAmenity(value: string): ResolvedAmenity | null {
  const trimmed = value.trim();
  if (!trimmed) return null;

  const slug = slugifyAmenity(trimmed);
  const id =
    (AMENITY_LABELS[trimmed] ? trimmed : undefined) ??
    (AMENITY_LABELS[slug] ? slug : undefined) ??
    AMENITY_ID_BY_LABEL.get(trimmed.toLowerCase()) ??
    AMENITY_ID_BY_SLUG.get(slug);

  if (id) {
    return {
      id,
      label: AMENITY_LABELS[id].label,
      category: AMENITY_LABELS[id].category,
    };
  }
  // Already readable. The slug is the identity so that "Borehole" stored on
  // one listing and "borehole" on another do not show up twice on a third.
  return { id: slug || trimmed, label: trimmed, category: null };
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
  // All four open on arrival. Everything here is what a tenant came to find
  // out, and three taps to read it on a phone is three chances to leave. They
  // still collapse, so a long list can be folded away.
  const [expandedSections, setExpandedSections] = useState<Set<string>>(
    () => new Set(["amenities", "utilities", "security", "policies"]),
  );

  const toggleSection = (section: string) => {
    const newSet = new Set(expandedSections);
    if (newSet.has(section)) {
      newSet.delete(section);
    } else {
      newSet.add(section);
    }
    setExpandedSections(newSet);
  };

  // Every stored amenity, readable and deduplicated. Nothing is dropped, so
  // the count beside the heading is the number of chips below it.
  const amenities: ResolvedAmenity[] = [];
  const seenAmenities = new Set<string>();
  for (const raw of listing.amenities ?? []) {
    if (typeof raw !== "string") continue;
    const resolved = resolveAmenity(raw);
    if (!resolved || seenAmenities.has(resolved.id)) continue;
    seenAmenities.add(resolved.id);
    amenities.push(resolved);
  }

  // Grouped in a fixed order, with whatever has no category last. Headings are
  // dropped entirely when there is only one group, which is the case for any
  // listing whose amenities are all stored as text: a single heading over the
  // whole list says nothing. When there are several, the last group needs one
  // too, or its chips read as part of the group above it.
  const amenityGroups = [...AMENITY_CATEGORY_ORDER, null]
    .map((category) => ({
      category,
      items: amenities.filter((a) => a.category === category),
    }))
    .filter((group) => group.items.length > 0);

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
        <li data-part="spec">
          <Bath size={19} aria-hidden="true" /> {listing.bathrooms}{" "}
          {listing.bathrooms === 1 ? "bathroom" : "bathrooms"}
        </li>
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
        {furnishing && (
          <span>
            <FurnishingIcon size={15} aria-hidden="true" /> {furnishing}
          </span>
        )}
        {condition && (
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

      {/* Amenities Section */}
      <CollapsibleSection
        title="Amenities & Features"
        icon={<Sparkles className="w-5 h-5" />}
        isOpen={expandedSections.has("amenities")}
        onToggle={() => toggleSection("amenities")}
        count={amenities.length}
      >
        {amenityGroups.length > 0 ? (
          <div className="space-y-4">
            {amenityGroups.map((group) => (
              <div key={group.category ?? "other"}>
                {amenityGroups.length > 1 && (
                  <h4 className="text-sm font-medium text-gray-500 uppercase tracking-wide mb-2">
                    {group.category ?? "other"}
                  </h4>
                )}
                <div className="flex flex-wrap gap-2">
                  {group.items.map((item) => (
                    <span
                      key={item.id}
                      className="inline-flex items-center text-sm bg-gray-100 text-gray-700 px-3 py-1.5 rounded-full"
                    >
                      {item.label}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-gray-500 text-sm">No amenities listed</p>
        )}
      </CollapsibleSection>

      {/* Utilities & Infrastructure */}
      <CollapsibleSection
        title="Utilities & Infrastructure"
        icon={<Zap className="w-5 h-5" />}
        isOpen={expandedSections.has("utilities")}
        onToggle={() => toggleSection("utilities")}
      >
        <div className="grid sm:grid-cols-2 gap-4">
          {/* Water */}
          <div className="flex items-start gap-3">
            <div data-part="utility-icon">
              <Droplets className="w-5 h-5 text-brand-600" />
            </div>
            <div>
              <p className="font-medium text-gray-900">Water Supply</p>
              <p className="text-sm text-gray-600">
                {listing.utilities.water
                  ? WATER_LABELS[listing.utilities.water]
                  : "Not specified"}
                {listing.utilities.has_storage && " • Tank Storage"}
              </p>
            </div>
          </div>

          {/* Power */}
          <div className="flex items-start gap-3">
            <div data-part="utility-icon">
              <Zap className="w-5 h-5 text-brand-600" />
            </div>
            <div>
              <p className="font-medium text-gray-900">Backup Power</p>
              <p className="text-sm text-gray-600">
                {listing.utilities.backup_power
                  ? BACKUP_POWER_LABELS[listing.utilities.backup_power]
                  : "Not specified"}
              </p>
            </div>
          </div>

          {/* Internet */}
          <div className="flex items-start gap-3">
            <div data-part="utility-icon">
              <Wifi className="w-5 h-5 text-brand-600" />
            </div>
            <div>
              <p className="font-medium text-gray-900">Internet</p>
              <p className="text-sm text-gray-600">
                {listing.utilities.internet_ready
                  ? "Internet Ready"
                  : "Not specified"}
                {listing.utilities.isps &&
                  listing.utilities.isps.length > 0 && (
                    <span className="block mt-0.5">
                      Available:{" "}
                      {listing.utilities.isps
                        .map((isp) => ISP_LABELS[isp] || isp)
                        .join(", ")}
                    </span>
                  )}
              </p>
            </div>
          </div>

          {/* Parking */}
          <div className="flex items-start gap-3">
            <div data-part="utility-icon">
              <Car className="w-5 h-5 text-gray-600" />
            </div>
            <div>
              <p className="font-medium text-gray-900">Parking</p>
              <p className="text-sm text-gray-600">
                {PARKING_LABELS[listing.parking]}
                {listing.parking_spaces > 0 &&
                  ` • ${listing.parking_spaces} space${listing.parking_spaces > 1 ? "s" : ""}`}
              </p>
            </div>
          </div>
        </div>
      </CollapsibleSection>

      {/* Security */}
      <CollapsibleSection
        title="Security"
        icon={<Shield className="w-5 h-5" />}
        isOpen={expandedSections.has("security")}
        onToggle={() => toggleSection("security")}
      >
        <div className="grid sm:grid-cols-3 gap-4">
          <div className="text-center p-4 bg-gray-50 rounded-lg">
            <p className="text-sm text-gray-500 mb-1">Security Guard</p>
            <p className="font-medium text-gray-900">
              {listing.security_features.guard
                ? SECURITY_GUARD_LABELS[listing.security_features.guard]
                : "Not specified"}
            </p>
          </div>
          <div className="text-center p-4 bg-gray-50 rounded-lg">
            <p className="text-sm text-gray-500 mb-1">CCTV</p>
            <p className="font-medium text-gray-900">
              {listing.security_features.cctv
                ? CCTV_LABELS[listing.security_features.cctv]
                : "Not specified"}
            </p>
          </div>
          <div className="text-center p-4 bg-gray-50 rounded-lg">
            <p className="text-sm text-gray-500 mb-1">Access Control</p>
            <p className="font-medium text-gray-900">
              {listing.security_features.access_control
                ? ACCESS_LABELS[listing.security_features.access_control]
                : "Not specified"}
            </p>
          </div>
        </div>
      </CollapsibleSection>

      {/* Policies */}
      <CollapsibleSection
        title="House Rules & Policies"
        icon={<Clock className="w-5 h-5" />}
        isOpen={expandedSections.has("policies")}
        onToggle={() => toggleSection("policies")}
      >
        <div className="grid sm:grid-cols-2 gap-4">
          <div className="flex items-center gap-3 p-3 bg-gray-50 rounded-lg">
            <PawPrint
              className={cn(
                "w-5 h-5",
                PET_POLICY_LABELS[listing.pet_policy].color,
              )}
            />
            <div>
              <p className="text-sm text-gray-500">Pets</p>
              <p
                className={cn(
                  "font-medium",
                  PET_POLICY_LABELS[listing.pet_policy].color,
                )}
              >
                {PET_POLICY_LABELS[listing.pet_policy].label}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3 p-3 bg-gray-50 rounded-lg">
            <Cigarette
              className={cn(
                "w-5 h-5",
                SMOKING_POLICY_LABELS[listing.smoking_policy].color,
              )}
            />
            <div>
              <p className="text-sm text-gray-500">Smoking</p>
              <p
                className={cn(
                  "font-medium",
                  SMOKING_POLICY_LABELS[listing.smoking_policy].color,
                )}
              >
                {SMOKING_POLICY_LABELS[listing.smoking_policy].label}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3 p-3 bg-gray-50 rounded-lg">
            <Calendar className="w-5 h-5 text-brand-600" />
            <div>
              <p className="text-sm text-gray-500">Lease Term</p>
              <p className="font-medium text-gray-900">
                {LEASE_TERM_LABELS[listing.lease_term]}
                {listing.min_lease_months > 1 &&
                  ` (Min ${listing.min_lease_months} months)`}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3 p-3 bg-gray-50 rounded-lg">
            <CreditCard className="w-5 h-5 text-brand-600" />
            <div>
              <p className="text-sm text-gray-500">Payment Methods</p>
              <p className="font-medium text-gray-900">
                {listing.payment_methods
                  .map((m) => PAYMENT_METHOD_LABELS[m] || m)
                  .join(", ") || "Not specified"}
              </p>
            </div>
          </div>
        </div>
      </CollapsibleSection>
    </div>
  );
}

// Collapsible section component
interface CollapsibleSectionProps {
  title: string;
  icon: React.ReactNode;
  isOpen: boolean;
  onToggle: () => void;
  count?: number;
  children: React.ReactNode;
}

function CollapsibleSection({
  title,
  icon,
  isOpen,
  onToggle,
  count,
  children,
}: CollapsibleSectionProps) {
  const panelId = useId();
  return (
    <div data-part="section">
      <h3>
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={isOpen}
          aria-controls={panelId}
        >
          <span>
            {icon} {title}
            {count ? (
              <small className="font-normal text-gray-600">({count})</small>
            ) : null}
          </span>
          {isOpen ? (
            <ChevronUp size={18} aria-hidden="true" />
          ) : (
            <ChevronDown size={18} aria-hidden="true" />
          )}
        </button>
      </h3>
      <div id={panelId} data-part="panel" hidden={!isOpen}>
        {children}
      </div>
    </div>
  );
}

export default ListingDetails;
