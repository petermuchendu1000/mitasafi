"use client";

/**
 * Records that this provider was viewed.
 *
 * THE WRITER THAT WAS MISSING
 *   useRecentlyViewed exposed addProvider and trackProviderView, RecentlyViewedSection
 *   renders the result on the home page, and nothing anywhere called either one. A
 *   repo-wide grep for the storage key found only the hook's own file. The section was
 *   therefore unreachable by construction: it returns null on an empty list, and the
 *   list could never be anything else.
 *
 *   This is the missing half. It is a client component because the provider page is a
 *   server component and the record lives in the viewer's own browser.
 *
 * WHY AN EFFECT IS RIGHT HERE
 *   Writing to storage is a side effect on an external system, which is what effects
 *   are for; it is not a render-time derivation. No setState, so nothing cascades and
 *   react-hooks/set-state-in-effect has nothing to say about it.
 *
 * WHY THE PROPS ARE FLAT
 *   Every value is a primitive, and the categories arrive as one joined string,
 *   so the dependency array is made of things that compare by value. Taking the
 *   provider object or a categories array instead would give the effect a new
 *   dependency identity on every render of the page and re-record the view each time.
 *
 * WHY THIS TAKES NAMES AND NOT IDS
 *   The prop was `categoryIds`, "Category ids, comma-joined", and what it stored
 *   went straight into the field RecentlyViewedSection prints as text under the
 *   provider's name on the home page. The caller passed uuids, so three home-page
 *   cards read "e93a4c7d-2d62-4a2c-9014-a4c8a97bc9ce" where they should have read
 *   "Painting". Nothing between the two ends resolved an id to a name, and nothing
 *   could: this is a localStorage record that outlives the page it was written on,
 *   so it has to hold text that is already readable.
 */

import { useEffect } from "react";
import { trackProviderView } from "@/hooks/useRecentlyViewed";

interface TrackProviderViewProps {
  id: string;
  businessName: string;
  tagline?: string | null;
  logoUrl?: string | null;
  ratingAverage?: number | null;
  ratingCount?: number | null;
  minPrice?: number | null;
  /**
   * Human category names joined with "|", e.g. "Painting|Interior Design".
   * Names, never ids: this is printed verbatim on the home page. A pipe is the
   * separator rather than a comma because a category name may contain a comma.
   */
  categoryNames?: string;
}

/** Split the joined prop and drop empty segments. */
function splitNames(joined: string): string[] {
  return joined
    .split("|")
    .map((name) => name.trim())
    .filter((name) => name.length > 0);
}

export function TrackProviderView({
  id,
  businessName,
  tagline = null,
  logoUrl = null,
  ratingAverage = null,
  ratingCount = null,
  minPrice = null,
  categoryNames = "",
}: TrackProviderViewProps) {
  useEffect(() => {
    trackProviderView({
      id,
      business_name: businessName,
      tagline,
      logo_url: logoUrl,
      rating_average: ratingAverage,
      rating_count: ratingCount,
      min_price: minPrice,
      categories: splitNames(categoryNames),
    });
  }, [
    id,
    businessName,
    tagline,
    logoUrl,
    ratingAverage,
    ratingCount,
    minPrice,
    categoryNames,
  ]);

  return null;
}
