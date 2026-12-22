/**
 * Listings Search Service
 *
 * Server-side functions for searching and filtering listings.
 * Supports pagination, area filtering, price range, and property types.
 */

import { createClient } from "@/lib/supabase/server";
import type { ListingCard, ListingRow } from "./types";
import { generateListingSlug, parseListingPhotos } from "./types";
import { canonicalListingLocationFilter, resolveListingLocationMatches } from "./location";
import {
  listingPriceColumn,
  normalizeListingIntent,
  type ListingIntent,
} from "./intent";
import {
  listingAreaFilter,
  listingKesFilter,
  listingKeywordFilter,
  listingLocationFilter,
  residentialListingFilter,
} from "./search-filters";

// Search parameters interface
export interface SearchParams {
  /** Existing callers and URLs remain rental searches unless sale is explicit. */
  intent?: ListingIntent;

  // Location
  area?: string;
  /** Multiple selected areas, matched as alternatives within one OR group. */
  areas?: readonly string[];
  city?: string;
  /** Canonical place identity supplied by catalogue-backed pages. */
  locationKey?: string;
  locationId?: string;
  /** Legacy fallback for callers that have not supplied a canonical key yet. */
  locationAreas?: readonly string[];

  // Property
  propertyType?: string;
  residentialOnly?: boolean;
  minBedrooms?: number;
  maxBedrooms?: number;

  // Price
  minPrice?: number;
  maxPrice?: number;
  currency?: "KES";

  // Features
  verified?: boolean;
  availableNow?: boolean;
  /** Only listings that carry a video walkthrough. */
  hasTour?: boolean;

  // Pagination
  page?: number;
  limit?: number;

  // Sorting
  sortBy?: "newest" | "price_low" | "price_high" | "popular";

  // Search query
  query?: string;

  /**
   * One landlord's homes only. Set by /landlords/[id], which is reached from
   * the "See N other homes" link on a listing's contact card. Not a filter the
   * search UI exposes: a landlord id is not something a tenant would type.
   */
  landlordId?: string;
}

export interface SearchResult {
  listings: ListingCard[];
  total: number;
  page: number;
  totalPages: number;
  error: string | null;
}

// Raw listing type from database query (includes commercial fields)
interface RawSearchListing {
  id: string;
  title: string;
  property_type: string;
  intent: string;
  area: string;
  city: string;
  bedrooms: number;
  bathrooms: number;
  rent_amount: number;
  sale_price: number | null;
  currency: string | null;
  cover_photo: string | null;
  photos: unknown;
  is_verified: boolean;
  has_tour: boolean | null;
  tour_duration_seconds: number | null;
  available_now: boolean | null;
  published_at: string | null;
  views_count: number;
  size_sqft: number | null;
  size_unit: "sqft" | "sqm" | null;
  furnishing: string | null;
  floor_level: string | null;
  parking: string | null;
  parking_spaces: number | null;
  // Commercial fields
  listing_category: "residential" | "commercial" | null;
  commercial_type: string | null;
  size_sqm: number | null;
  workstation_capacity: number | null;
  building_grade: string | null;
  seating_capacity: number | null;
  frontage_width_m: number | null;
  clear_height_m: number | null;
  loading_docks: number | null;
  parking_spaces_count: number | null;
  room_count: number | null;
  plot_size_acres: number | null;
}

/**
 * Search listings with filters and pagination
 */
export async function searchListings(
  params: SearchParams,
  client?: Awaited<ReturnType<typeof createClient>>,
): Promise<SearchResult> {
  const supabase = client ?? (await createClient());
  const intent = normalizeListingIntent(params.intent);
  const priceColumn = listingPriceColumn(intent);

  const {
    area,
    areas,
    city,
    locationKey,
    locationId,
    locationAreas,
    propertyType,
    residentialOnly,
    minBedrooms,
    maxBedrooms,
    minPrice,
    maxPrice,
    currency,
    verified,
    availableNow,
    hasTour,
    page = 1,
    limit = 12,
    sortBy = "newest",
    query,
    landlordId,
  } = params;

  try {
    const { locationMatch, areaMatches } = resolveListingLocationMatches({
      area,
      areas,
      city,
      locationKey,
      locationId,
    });

    // Build the query (includes commercial fields for both residential and commercial)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let queryBuilder = (supabase as any)
      .from("listings")
      .select(
        `
        id,
        title,
        property_type,
        intent,
        area,
        city,
        bedrooms,
        bathrooms,
        rent_amount,
        sale_price,
        currency,
        cover_photo,
        photos,
        has_tour,
        tour_duration_seconds,
        is_verified,
        available_now,
        published_at,
        views_count,
        size_sqft,
        size_unit,
        furnishing,
        floor_level,
        parking,
        parking_spaces,
        listing_category,
        commercial_type,
        size_sqm,
        workstation_capacity,
        building_grade,
        seating_capacity,
        frontage_width_m,
        clear_height_m,
        loading_docks,
        parking_spaces_count,
        room_count,
        plot_size_acres
      `,
        { count: "exact" },
      )
      .eq("status", "active")
      .eq("intent", intent);

    // Apply all selected areas as one OR group. Unknown typed areas retain the
    // legacy substring search; resolved places use canonical aliases and
    // parent-town semantics.
    if (areaMatches.length) {
      const areaFilter = areaMatches
        .map(({ value, match }) => match
          ? canonicalListingLocationFilter(match)
          : listingAreaFilter(value))
        .filter(Boolean)
        .join(",");
      if (areaFilter) queryBuilder = queryBuilder.or(areaFilter);
    }

    if (city) {
      queryBuilder = queryBuilder.eq("city", city);
    }

    if (locationMatch) {
      queryBuilder = queryBuilder.or(canonicalListingLocationFilter(locationMatch));
    } else if (locationAreas?.length) {
      queryBuilder = queryBuilder.or(listingLocationFilter(locationAreas));
    }

    if (residentialOnly) {
      queryBuilder = queryBuilder.or(residentialListingFilter);
    }

    if (propertyType) {
      queryBuilder = queryBuilder.eq("property_type", propertyType);
    }

    if (minBedrooms !== undefined) {
      queryBuilder = queryBuilder.gte("bedrooms", minBedrooms);
    }

    if (maxBedrooms !== undefined) {
      queryBuilder = queryBuilder.lte("bedrooms", maxBedrooms);
    }

    if (minPrice !== undefined) {
      queryBuilder = queryBuilder.gte(priceColumn, minPrice);
    }

    if (maxPrice !== undefined) {
      queryBuilder = queryBuilder.lte(priceColumn, maxPrice);
    }

    if (currency) {
      queryBuilder = queryBuilder.or(listingKesFilter);
    }

    if (verified === true) {
      queryBuilder = queryBuilder.eq("is_verified", true);
    }

    if (availableNow === true) {
      queryBuilder = queryBuilder.eq("available_now", true);
    }

    if (hasTour === true) {
      queryBuilder = queryBuilder.eq("has_tour", true);
    }

    if (landlordId) {
      queryBuilder = queryBuilder.eq("landlord_id", landlordId);
    }

    if (query) {
      queryBuilder = queryBuilder.or(listingKeywordFilter(query));
    }

    // Apply sorting
    //
    // A tour earns a lift in the DEFAULT order only. That is where nearly all
    // browsing happens, so it is a real incentive, and it leaves the explicit
    // sorts honest: somebody who asked for cheapest-first wants cheapest
    // first, not cheapest-with-a-video first. has_tour is a generated column
    // (20261209010000) so this cannot be gamed by writing a flag -- the
    // listing has to actually carry an object in the bucket.
    if (sortBy === "newest" || sortBy === undefined) {
      queryBuilder = queryBuilder.order("has_tour", {
        ascending: false,
        nullsFirst: false,
      });
    }

    switch (sortBy) {
      case "price_low":
        queryBuilder = queryBuilder.order(priceColumn, { ascending: true });
        break;
      case "price_high":
        queryBuilder = queryBuilder.order(priceColumn, { ascending: false });
        break;
      case "popular":
        queryBuilder = queryBuilder.order("views_count", { ascending: false });
        break;
      case "newest":
      default:
        queryBuilder = queryBuilder.order("published_at", {
          ascending: false,
          nullsFirst: false,
        });
        break;
    }

    // Apply pagination
    const from = (page - 1) * limit;
    const to = from + limit - 1;
    queryBuilder = queryBuilder.range(from, to);

    // Execute query
    const { data, count, error } = await queryBuilder;

    if (error) {
      throw error;
    }

    const listings = (data as RawSearchListing[] | null) || [];
    const total = count || 0;

    // Transform to ListingCard format
    const cards: ListingCard[] = listings.map((listing) => {
      let coverPhoto = listing.cover_photo;
      if (!coverPhoto && listing.photos) {
        const photos = parseListingPhotos(listing.photos);
        coverPhoto = photos[0]?.url || null;
      }

      return {
        id: listing.id,
        title: listing.title,
        slug: generateListingSlug(listing as unknown as ListingRow),
        property_type: listing.property_type,
        intent: normalizeListingIntent(listing.intent),
        area: listing.area,
        city: listing.city,
        bedrooms: listing.bedrooms,
        bathrooms: listing.bathrooms,
        rent_amount: listing.rent_amount,
        sale_price: listing.sale_price,
        currency: listing.currency || "KES",
        cover_photo: coverPhoto,
        is_verified: listing.is_verified,
        has_tour: listing.has_tour ?? false,
        tour_duration_seconds: listing.tour_duration_seconds ?? null,
        available_now: listing.available_now,
        published_at: listing.published_at,
        // Residential details
        size_sqft: listing.size_sqft,
        size_unit: listing.size_unit,
        furnishing: listing.furnishing as ListingCard["furnishing"],
        floor_level: listing.floor_level,
        parking: listing.parking as ListingCard["parking"],
        parking_spaces: listing.parking_spaces,
        // Commercial fields
        listing_category: listing.listing_category,
        commercial_type:
          listing.commercial_type as ListingCard["commercial_type"],
        size_sqm: listing.size_sqm,
        workstation_capacity: listing.workstation_capacity,
        building_grade: listing.building_grade,
        seating_capacity: listing.seating_capacity,
        frontage_width_m: listing.frontage_width_m,
        clear_height_m: listing.clear_height_m,
        loading_docks: listing.loading_docks,
        parking_spaces_count: listing.parking_spaces_count,
        room_count: listing.room_count,
        plot_size_acres: listing.plot_size_acres,
      };
    });

    return {
      listings: cards,
      total,
      page,
      totalPages: Math.ceil(total / limit),
      error: null,
    };
  } catch (error) {
    console.error("Error searching listings:", error);
    return {
      listings: [],
      total: 0,
      page: 1,
      totalPages: 0,
      error:
        error instanceof Error ? error.message : "Failed to search listings",
    };
  }
}

/**
 * Get available filter options (areas, price ranges, etc.)
 */
export async function getFilterOptions(): Promise<{
  areas: string[];
  propertyTypes: string[];
  priceRanges: { min: number; max: number };
}> {
  const supabase = await createClient();

  try {
    // Get unique areas
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: areaData } = await (supabase as any)
      .from("listings")
      .select("area")
      .eq("status", "active")
      .eq("intent", "rent")
      .order("area");

    const areas = [
      ...new Set(
        (areaData as { area: string }[] | null)?.map((d) => d.area) || [],
      ),
    ];

    // Get unique property types
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: typeData } = await (supabase as any)
      .from("listings")
      .select("property_type")
      .eq("status", "active")
      .eq("intent", "rent");

    const propertyTypes = [
      ...new Set(
        (typeData as { property_type: string }[] | null)?.map(
          (d) => d.property_type,
        ) || [],
      ),
    ];

    // Get price range
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: priceData } = await (supabase as any)
      .from("listings")
      .select("rent_amount")
      .eq("status", "active")
      .eq("intent", "rent")
      .order("rent_amount");

    const prices =
      (priceData as { rent_amount: number }[] | null)?.map(
        (d) => d.rent_amount,
      ) || [];
    const priceRanges = {
      min: prices.length > 0 ? Math.min(...prices) : 0,
      max: prices.length > 0 ? Math.max(...prices) : 200000,
    };

    return { areas, propertyTypes, priceRanges };
  } catch (error) {
    console.error("Error getting filter options:", error);
    return {
      areas: [],
      propertyTypes: [],
      priceRanges: { min: 0, max: 200000 },
    };
  }
}

/**
 * Get listing counts by area for homepage/browse
 */
export async function getListingCountsByArea(): Promise<
  { area: string; count: number }[]
> {
  const supabase = await createClient();

  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data } = await (supabase as any)
      .from("listings")
      .select("area")
      .eq("status", "active")
      .eq("intent", "rent");

    if (!data) return [];

    // Count by area
    const counts: Record<string, number> = {};
    (data as { area: string }[]).forEach(({ area }) => {
      counts[area] = (counts[area] || 0) + 1;
    });

    return Object.entries(counts)
      .map(([area, count]) => ({ area, count }))
      .sort((a, b) => b.count - a.count);
  } catch (error) {
    console.error("Error getting listing counts:", error);
    return [];
  }
}
