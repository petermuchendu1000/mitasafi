/**
 * Get Listing
 *
 * Fetches a single listing by ID with landlord info.
 * Used by the listing detail page.
 */

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolveListingRef } from "./id-prefix";
import { maskPhone } from "./phone";
import { normalizeListingIntent } from "./intent";
import type { Listing, LandlordInfo, PropertyType } from "./types";
import {
  parseListingPhotos,
  parseSecurityFeatures,
  parseUtilities,
} from "./types";

export interface GetListingResult {
  listing: Listing | null;
  error: string | null;
}

// Type for the raw listing data from Supabase
interface RawListingData {
  id: string;
  landlord_id: string;
  building_id: string | null;
  unit_id: string | null;

  // Basic Info
  title: string;
  description: string;
  property_type: string;
  intent: string;

  // Location
  building_name: string | null;
  address: string | null;
  area: string;
  city: string;
  landmarks: string | null;
  latitude: number | null;
  longitude: number | null;
  hide_exact_address: boolean;

  // Property Details
  bedrooms: number;
  bathrooms: number;
  size_sqft: number | null;
  size_unit: string | null;
  size_sqm: number | null;
  plot_size_acres: number | null;
  listing_category: "residential" | "commercial" | null;
  floor_level: string | null;
  total_floors: number | null;
  year_built: number | null;
  condition: string | null;
  furnishing: string;

  // Amenities
  amenities: string[] | null;

  // Parking
  parking: string;
  parking_spaces: number;

  // Policies
  pet_policy: string;
  smoking_policy: string;
  pets_allowed: boolean;
  smoking_allowed: boolean;
  children_allowed: boolean;

  // Security & Utilities (JSON)
  security_features: unknown;
  utilities: unknown;

  // Photos
  photos: unknown;
  cover_photo: string | null;
  video_url: string | null;
  tour_path: string | null;
  tour_duration_seconds: number | null;
  tour_size_bytes: number | null;
  has_tour: boolean | null;

  // Pricing
  rent_amount: number;
  sale_price: number | null;
  currency: string;
  rent_negotiable: boolean;
  deposit_months: number | null;
  deposit_amount: number | null;
  service_charge: number | null;

  // Lease Terms
  lease_term: string | null;
  min_lease_months: number | null;

  // Availability
  available_from: string | null;
  available_now: boolean | null;

  // Payment
  payment_methods: string[];
  rent_includes: string[] | null;

  // Status
  status: string;

  // Analytics
  views_count: number;
  inquiries_count: number;

  // Verification
  is_verified: boolean;

  // Timestamps
  published_at: string | null;
  created_at: string;
  updated_at: string;

  // Landlord join
}

/**
 * The two facts the contact card needs that profiles_public cannot give it:
 * a mask of the landlord's number, and how many other homes they have listed.
 *
 * The phone is read with the service-role client because it has to be. A
 * browser cannot reach it: profiles has exactly three RLS policies and its
 * SELECT one is `auth.uid() = id`, and profiles_public deliberately exposes
 * only id, full_name, avatar_url and is_verified. Widening either one to carry
 * a phone would publish every landlord's direct line to anyone holding the
 * anon key, which is the exposure 20260335000000 was written to close.
 *
 * So the number is read here, on the server, and maskPhone() runs on it before
 * it is returned. Only the mask crosses to the browser. The full number is
 * served by POST /api/inquiries with reveal_contact set, after the enquirer
 * has given their own name and number and a lead row exists.
 *
 * The listing count needs no privilege: active listings are publicly readable,
 * so it goes through the caller's own client.
 *
 * Everything here is best-effort. createAdminClient() throws outright when
 * SUPABASE_SERVICE_ROLE_KEY is absent, which is the normal state in a local
 * build and in tests, and a blank contact panel must never take down the
 * listing page. Both reads are therefore wrapped and both failures degrade to
 * a null mask and a zero count.
 */
async function landlordContactFacts(
  landlordId: string,
  currentListingId: string,
): Promise<{ mask: string | null; otherListings: number }> {
  let mask: string | null = null;
  let otherListings = 0;

  try {
    const { data } = await createAdminClient()
      .from("profiles")
      .select("phone")
      .eq("id", landlordId)
      .maybeSingle();
    mask = maskPhone((data as { phone: string | null } | null)?.phone);
  } catch (error) {
    console.error("[Listings] landlord phone mask unavailable:", error);
  }

  try {
    const supabase = await createClient();
    const { count } = await supabase
      .from("listings_public")
      .select("id", { count: "exact", head: true })
      .eq("landlord_id", landlordId)
      .eq("status", "active")
      .neq("id", currentListingId);
    otherListings = count ?? 0;
  } catch (error) {
    console.error("[Listings] landlord listing count unavailable:", error);
  }

  return { mask, otherListings };
}

/**
 * Fetch a listing by ID (server-side)
 * Includes landlord profile info and increments view count
 */
export async function getListingById(
  listingId: string,
  options: { incrementViews?: boolean; includeUnavailable?: boolean } = {},
): Promise<GetListingResult> {
  const supabase = await createClient();
  const { incrementViews = true, includeUnavailable = false } = options;

  try {
    // The landlord is resolved in a SECOND query, not embedded.
    //
    // This used to be `profiles:landlord_id ( id, full_name, avatar_url,
    // is_verified )`. That embed read the profiles TABLE under RLS and only
    // ever worked because of `profiles_public_read USING (true)` -- a policy
    // that also handed every signed-in account every other user's email, phone
    // and metadata, because RLS gates rows and cannot gate columns.
    // 20260335000000 dropped it, and this call site was missed: a PostgREST
    // embed filtered by RLS resolves to NULL rather than erroring, so the
    // landlord card silently went blank on every listing page with nothing
    // logged and nothing thrown.
    //
    // The landlord now comes from public.profiles_public, which 20260338000000
    // extended with `is_verified` and with a branch admitting the landlord of
    // any listing whose status is 'active'.
    //
    // That branch is DELIBERATELY NARROWER than the public read policy on
    // listings. 20260339000000 widened `listings_public_read` to admit paused
    // and rented as well, because the waitlist and saved-listings reads need
    // them -- but it did not widen this view. A property being viewable is not
    // a reason to publish its owner's name, and none of those reads wants one.
    // So for a paused or rented listing this lookup returns no row and the
    // landlord card is intentionally absent. Do not "align" the two
    // predicates; a guard in 20260339000000 and V17 of
    // supabase/tests/public_visibility_test.sql both fail if you do.
    //
    // Kept as a separate `.eq()` rather than an embed on the view: PostgREST
    // can sometimes infer a relationship through a view, but that inference is
    // not something a public page should silently depend on -- when it fails it
    // fails at request time, as PGRST200, in production.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let query = (supabase as any)
      // Reads listings_public, not listings: 20260340000000 revoked the client
      // SELECT privilege on address, building_name, latitude and longitude,
      // because hide_exact_address was enforced nowhere and PostgREST serves
      // the table directly to anyone holding the public anon key. The view
      // masks those four per that flag -- and returns them in full to the
      // landlord -- so select("*") here is still complete for the viewer it
      // is allowed to be complete for.
      .from("listings_public")
      .select("*")
      .eq("id", listingId);

    // If not including unavailable, only get active listings
    if (!includeUnavailable) {
      query = query.eq("status", "active");
    }

    const { data, error } = await query.single();

    if (error) {
      if (error.code === "PGRST116") {
        return { listing: null, error: "Listing not found" };
      }
      throw error;
    }

    if (!data) {
      return { listing: null, error: "Listing not found" };
    }

    const listing = data as RawListingData;

    // Increment view count only for active listings (fire and forget)
    if (incrementViews && listing.status === "active") {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (supabase as any)
        .rpc("increment_listing_views", { listing_id: listingId })
        .then(() => {});
    }

    // Parse JSON fields and structure landlord info
    let profileData: LandlordInfo | null = null;
    // Sale enquiries go to the MitaSafi team, not through the rental contact
    // flow. Do not serialize a landlord contact card into a sale page payload.
    if (listing.landlord_id && normalizeListingIntent(listing.intent) === "rent") {
      const { data: landlordRow, error: landlordError } = await supabase
        .from("profiles_public")
        .select("id, full_name, avatar_url, is_verified")
        .eq("id", listing.landlord_id)
        .maybeSingle();

      if (landlordError) {
        // A missing landlord card must not blank the whole listing.
        console.error("[Listings] landlord lookup failed:", landlordError);
      } else if (landlordRow?.id) {
        const { mask, otherListings } = await landlordContactFacts(
          landlordRow.id,
          listingId,
        );
        profileData = {
          id: landlordRow.id,
          full_name: landlordRow.full_name,
          avatar_url: landlordRow.avatar_url,
          is_verified: landlordRow.is_verified ?? false,
          phone_mask: mask,
          other_listings: otherListings,
        };
      }
    }

    // Cast to Listing type with proper field transformations
    const parsedListing: Listing = {
      ...listing,
      property_type: listing.property_type as PropertyType,
      intent: normalizeListingIntent(listing.intent),
      sale_price: listing.sale_price ?? null,
      size_unit: listing.size_unit as "sqft" | "sqm" | null,
      condition: listing.condition as Listing["condition"],
      furnishing: listing.furnishing as Listing["furnishing"],
      parking: listing.parking as Listing["parking"],
      pet_policy: listing.pet_policy as Listing["pet_policy"],
      smoking_policy: listing.smoking_policy as Listing["smoking_policy"],
      lease_term: listing.lease_term as Listing["lease_term"],
      photos: parseListingPhotos(listing.photos),
      security_features: parseSecurityFeatures(listing.security_features),
      utilities: parseUtilities(listing.utilities),
      landlord: profileData || undefined,
    };

    return { listing: parsedListing, error: null };
  } catch (error) {
    console.error("Error fetching listing:", error);
    return {
      listing: null,
      error: error instanceof Error ? error.message : "Failed to fetch listing",
    };
  }
}

/**
 * Fetch a listing by slug (for SEO-friendly URLs)
 * Extracts ID from end of slug: "2br-apartment-kilimani-abc12345" -> "abc12345..."
 */
export async function getListingBySlug(
  slug: string,
): Promise<GetListingResult> {
  // An index range scan on the primary key, not a page of rows filtered in
  // JavaScript. See the note at the top of lib/listings/id-prefix.ts for why
  // the old form was unsound rather than merely slow.
  const ref = resolveListingRef(slug);
  if (!ref) return { listing: null, error: "Invalid listing URL" };

  if (ref.kind === "id") return getListingById(ref.id);

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("listings")
    .select("id")
    .gte("id", ref.lo)
    .lte("id", ref.hi)
    .eq("status", "active")
    .order("id")
    .limit(1)
    .maybeSingle();

  if (error) return { listing: null, error: "Failed to search listings" };
  if (!data) return { listing: null, error: "Listing not found" };

  return getListingById(data.id);
}

/**
 * Check if user can view full listing details
 * (for future premium features)
 */
export async function canViewFullListing(listingId: string): Promise<boolean> {
  // For now, all active listings are fully viewable
  // Future: Check if user has premium, if listing is verified-only, etc.
  return true;
}
