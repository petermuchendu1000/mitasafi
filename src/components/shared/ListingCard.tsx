/**
 * Shared Listing Card Component
 *
 * Compact, Fiverr-style card for displaying listings.
 * Used across public browse pages and landlord dashboard.
 * Supports both residential and commercial property types.
 *
 * Design: Compact 16:10 aspect ratio, minimal padding
 */

"use client";

import Link from "next/link";
import Image from "next/image";
import { cn } from "@/lib/utils";
import {
  isResidentialLand,
  listingPrice,
  listingRentedStatusLabel,
  listingSize,
  normalizeListingIntent,
} from "@/lib/listings/intent";
import {
  Bed,
  Bath,
  Maximize2,
  MapPin,
  Eye,
  MessageSquare,
  CheckCircle,
  Heart,
  // Commercial icons
  Users,
  Building2,
  UtensilsCrossed,
  Ruler,
  Truck,
  Car,
  Hotel,
  LandPlot,
} from "lucide-react";
import { useState, useEffect } from "react";
import {
  addSavedListing,
  removeSavedListing,
} from "@/lib/saved-listings/store";
import {
  reconcileSavedListingsWithServer,
  invalidateSavedListingsSync,
} from "@/lib/saved-listings/sync";
import { useIsListingSaved } from "@/lib/saved-listings/useIsListingSaved";
import { TourBadge } from "@/components/listings/TourPlayer";
import {
  type ListingCardData,
  PROPERTY_TYPE_LABELS,
  STATUS_BADGE_CONFIG,
  formatCurrency,
  getRelativeTime,
} from "./listing-types";

// =============================================================================
// TYPES
// =============================================================================

type CardVariant = "public" | "landlord";

interface ListingCardProps {
  listing: ListingCardData;
  variant?: CardVariant;
  priority?: boolean;
  className?: string;
  // Landlord-specific actions (optional)
  actions?: React.ReactNode;
  isUpdating?: boolean;
  // Link configuration
  href?: string;
  linkTarget?: "_self" | "_blank";
}

// The storage key used to be declared here too, and so did this card's own
// local/server reconciliation. Both now live in @/lib/saved-listings: the store owns
// the key, and sync.ts owns the one merge policy. The copy that stood here kept
// `local ∩ server`, which deleted every save made before signing in.

// =============================================================================
// METRIC COMPONENTS
// =============================================================================

interface MetricProps {
  icon: React.ReactNode;
  value: string | number | null | undefined;
  unit?: string;
}

function Metric({ icon, value, unit }: MetricProps) {
  if (value === null || value === undefined) return null;
  return (
    <span className="flex items-center gap-0.5">
      {icon}
      {typeof value === "number" ? value.toLocaleString() : value}
      {unit && <span className="text-xs text-gray-400">{unit}</span>}
    </span>
  );
}

function ResidentialMetrics({ listing }: { listing: ListingCardData }) {
  const size = listingSize(listing);
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-gray-600">
      <Metric icon={<Bed className="w-3 h-3" />} value={listing.bedrooms} />
      <Metric icon={<Bath className="w-3 h-3" />} value={listing.bathrooms} />
      {size && (
        <Metric
          icon={<Maximize2 className="w-3 h-3" />}
          value={size.value}
          unit={size.unit}
        />
      )}
    </div>
  );
}

function CommercialMetrics({ listing }: { listing: ListingCardData }) {
  const commercialType = listing.commercial_type;

  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-gray-600">
      {/* Size in sqm for all commercial */}
      {listing.size_sqm && (
        <Metric
          icon={<Maximize2 className="w-3 h-3" />}
          value={listing.size_sqm}
          unit="sqm"
        />
      )}

      {/* Type-specific metrics */}
      {commercialType === "office" && (
        <>
          <Metric
            icon={<Users className="w-3 h-3" />}
            value={listing.workstation_capacity}
          />
          {listing.building_grade && (
            <Metric
              icon={<Building2 className="w-3 h-3" />}
              value={`${listing.building_grade}`}
            />
          )}
        </>
      )}

      {(commercialType === "retail" || commercialType === "food_beverage") && (
        <>
          {listing.seating_capacity && (
            <Metric
              icon={<UtensilsCrossed className="w-3 h-3" />}
              value={listing.seating_capacity}
            />
          )}
          {listing.frontage_width_m && (
            <Metric
              icon={<Ruler className="w-3 h-3" />}
              value={listing.frontage_width_m}
              unit="m"
            />
          )}
        </>
      )}

      {commercialType === "warehouse" && (
        <>
          {listing.clear_height_m && (
            <Metric
              icon={<Ruler className="w-3 h-3" />}
              value={listing.clear_height_m}
              unit="m"
            />
          )}
          {listing.loading_docks !== null &&
            listing.loading_docks !== undefined &&
            listing.loading_docks > 0 && (
              <Metric
                icon={<Truck className="w-3 h-3" />}
                value={listing.loading_docks}
              />
            )}
        </>
      )}

      {commercialType === "automotive" && (
        <Metric
          icon={<Car className="w-3 h-3" />}
          value={listing.parking_spaces_count}
        />
      )}

      {commercialType === "hospitality" && (
        <Metric
          icon={<Hotel className="w-3 h-3" />}
          value={listing.room_count}
        />
      )}

      {commercialType === "commercial_land" && (
        <Metric
          icon={<LandPlot className="w-3 h-3" />}
          value={listing.plot_size_acres}
          unit="ac"
        />
      )}
    </div>
  );
}

function ListingMetrics({ listing }: { listing: ListingCardData }) {
  const isCommercial = listing.listing_category === "commercial";

  if (isResidentialLand(listing)) {
    const size = listingSize(listing);
    return (
      <div className="flex flex-wrap items-center gap-2 text-xs text-gray-600">
        <Metric
          icon={<LandPlot className="w-3 h-3" />}
          value={size?.value}
          unit={size?.unit}
        />
      </div>
    );
  }

  if (isCommercial) {
    return <CommercialMetrics listing={listing} />;
  }

  return <ResidentialMetrics listing={listing} />;
}

// =============================================================================
// MAIN COMPONENT
// =============================================================================

export function ListingCard({
  listing,
  variant = "public",
  priority = false,
  className,
  actions,
  isUpdating = false,
  href,
  linkTarget = "_self",
}: ListingCardProps) {
  const [imageError, setImageError] = useState(false);

  // Subscribed, not sampled at mount, and no longer overridden by the server round-trip
  // below. The mount effect used to seed this from localStorage and then call
  // setIsSaved(ids.has(id)) with the fetch result — so for a signed-out visitor, whose
  // /api/saved-listings call answers 401 and yields an empty set, every heart was cleared
  // on every mount. Local-first saves are the whole point of this key for that visitor.
  const isSaved = useIsListingSaved(listing.id);

  // Get cover image
  const coverImage = listing.cover_photo || listing.photos?.[0]?.url;

  // Generate link href
  const linkHref =
    href ||
    (variant === "landlord"
      ? `/dashboard/landlord/listings/${listing.id}`
      : `/listings/${listing.id}`);

  // Status badge
  const statusBadge =
    STATUS_BADGE_CONFIG[listing.status] || STATUS_BADGE_CONFIG.draft;
  const isSale = normalizeListingIntent(listing.intent) === "sale";
  const price = listingPrice(listing);
  const statusLabel =
    listing.status === "rented"
      ? listingRentedStatusLabel(listing.intent)
      : statusBadge.label;

  // Property type label
  const propertyTypeLabel =
    PROPERTY_TYPE_LABELS[listing.property_type] || listing.property_type;

  // Pull the logged-in user's saved listings once per 30s across all cards. There is no
  // setState here any more: the sync's only job is to reconcile storage, and storage
  // notifies, so the result reaches this card and every other reader the same way. That
  // also means a card no longer needs to be the one that awaited the fetch to see it.
  useEffect(() => {
    if (variant === "public") {
      void reconcileSavedListingsWithServer();
    }
  }, [variant]);

  const handleSave = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();

    if (variant !== "public") return;

    const newSavedState = !isSaved;

    // The optimistic update IS the write: it notifies synchronously, this card and every
    // other view of the listing are subscribed, so there is no separate setState to keep
    // in step with storage.
    if (newSavedState) {
      addSavedListing(listing.id, listing.status || "active");
    } else {
      removeSavedListing(listing.id);
    }

    try {
      // Sync to database (for notifications to work)
      // This runs in background - doesn't block UI
      const url = newSavedState
        ? "/api/saved-listings"
        : `/api/saved-listings?listing_id=${listing.id}`;

      const response = await fetch(url, {
        method: newSavedState ? "POST" : "DELETE",
        headers: { "Content-Type": "application/json" },
        ...(newSavedState && {
          body: JSON.stringify({ listing_id: listing.id }),
        }),
      });

      if (!response.ok) {
        // If not authenticated, that's okay - localStorage still works
        // User just won't get notifications
        const data = await response.json();
        if (response.status !== 401) {
          console.error("Failed to sync saved listing:", data.error);
        }
      } else {
        // Invalidate cache so next card fetch gets fresh data
        invalidateSavedListingsSync();
      }
    } catch (err) {
      console.error("Failed to save listing:", err);
      // Undo the optimistic write. The previous line here was setIsSaved(!isSaved), and
      // `isSaved` in this closure is the PRE-CLICK value, so !isSaved was newSavedState —
      // it re-asserted the state it meant to undo, and storage was never reverted at all.
      // Inverting the operation (rather than restoring a whole list captured earlier)
      // keeps any save made for a different listing in the meantime.
      if (newSavedState) {
        removeSavedListing(listing.id);
      } else {
        addSavedListing(listing.id, listing.status || "active");
      }
    }
  };

  const CardContent = (
    <>
      {/* Image - Clean, minimal overlays */}
      <div
        data-part="photo"
        className="relative aspect-[16/10] bg-gray-100 rounded-t-lg overflow-hidden"
      >
        {coverImage && !imageError ? (
          <Image
            src={coverImage}
            alt={listing.title}
            fill
            className={cn(
              "object-cover transition-transform duration-300",
              listing.status === "active" || variant === "landlord"
                ? "group-hover:scale-105"
                : "grayscale opacity-75",
            )}
            sizes="(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 20vw"
            priority={priority}
            onError={() => setImageError(true)}
            unoptimized
          />
        ) : (
          <div className="absolute inset-0 flex items-center justify-center text-gray-400">
            <Maximize2 className="w-8 h-8" />
          </div>
        )}

        {isSale && (
          <span className="absolute left-2 top-2 z-10 rounded-full bg-white/95 px-2.5 py-1 text-xs font-semibold text-brand-800 shadow-sm">
            For sale
          </span>
        )}

        {/* Video tour marker. On the image rather than in the status row,
            because that row already carries Verified or Available and a tour is
            a different kind of fact. Hidden on an unavailable listing, where the
            overlay below is the thing to read. */}
        {listing.has_tour && listing.status === "active" && (
          <div className="absolute bottom-2 left-2 z-10">
            <TourBadge />
          </div>
        )}

        {/* Unavailable overlay for non-active public listings */}
        {variant === "public" && listing.status !== "active" && (
          <div className="absolute inset-0 bg-black/20 flex items-center justify-center">
            <span className="px-3 py-1.5 bg-white/95 rounded-full text-xs font-semibold text-gray-700 shadow-sm">
              {listing.status === "rented"
                ? isSale
                  ? "No longer available"
                  : "Rented Out"
                : "Currently Unavailable"}
            </span>
          </div>
        )}
      </div>

      {/* Content - Organized hierarchy */}
      <div data-part="content" className="p-4 overflow-hidden">
        {/* Row 1: Price + Status/Verified */}
        <div
          data-part="amount"
          className="flex items-center justify-between mb-2"
        >
          <span
            className={cn(
              "text-lg font-bold",
              listing.status !== "active" && variant === "public"
                ? "text-gray-400"
                : "text-gray-900",
            )}
          >
            {price === null
              ? "Price on request"
              : formatCurrency(price, listing.currency)}
            {!isSale && price !== null && (
              <span className="text-sm font-normal text-gray-500">/mo</span>
            )}
          </span>

          {variant === "landlord" ? (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-gray-600">
              <span
                className={cn("w-1.5 h-1.5 rounded-full", statusBadge.dot)}
              />
              {statusLabel}
            </span>
          ) : listing.status === "rented" ? (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-600">
              <span className="w-1.5 h-1.5 rounded-full bg-blue-500" />
              {listingRentedStatusLabel(listing.intent)}
            </span>
          ) : listing.status === "paused" ? (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-600">
              <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
              Unavailable
            </span>
          ) : listing.is_verified ? (
            <span className="inline-flex items-center gap-1 text-xs font-medium text-teal-600">
              <CheckCircle className="w-3.5 h-3.5" />
              Verified
            </span>
          ) : !isSale && listing.available_now ? (
            <span className="text-xs font-semibold text-teal-600 uppercase tracking-wide">
              Available
            </span>
          ) : null}
        </div>

        {/* Row 2: Title */}
        <h3
          className={cn(
            "font-semibold text-sm leading-snug transition-colors line-clamp-2 mb-1.5",
            listing.status !== "active" && variant === "public"
              ? "text-gray-400"
              : "text-gray-900 group-hover:text-teal-600",
          )}
        >
          {listing.title}
        </h3>

        {/* Row 3: Location */}
        <p
          data-part="location"
          className="text-xs text-gray-500 flex items-center gap-1 mb-2"
        >
          <MapPin className="w-3 h-3 flex-shrink-0" />
          <span className="truncate">
            {listing.area}
            {listing.city ? `, ${listing.city}` : ""}
          </span>
        </p>

        {/* Row 4: Type + Metrics */}
        <div
          data-part="details"
          className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-gray-500 mb-2"
        >
          <span className="font-medium flex-shrink-0">{propertyTypeLabel}</span>
          <span className="text-gray-300">•</span>
          <div className="flex-1 min-w-0">
            <ListingMetrics listing={listing} />
          </div>
        </div>

        {/* Row 5: Stats + Time */}
        <div
          data-part="activity"
          className="flex items-center justify-between pt-2 border-t border-gray-100"
        >
          <div className="flex items-center gap-3 text-xs text-gray-400">
            {(variant === "landlord" || listing.views_count > 0) && (
              <span className="flex items-center gap-1">
                <Eye className="w-3 h-3" />
                {listing.views_count}
              </span>
            )}
            {variant === "landlord" && (
              <span className="flex items-center gap-1">
                <MessageSquare className="w-3 h-3" />
                {listing.inquiries_count}
              </span>
            )}
          </div>
          {(listing.published_at || listing.created_at) && (
            <span className="text-xs text-gray-400" suppressHydrationWarning>
              {getRelativeTime(listing.published_at || listing.created_at)}
            </span>
          )}
        </div>
      </div>
    </>
  );

  return (
    <div
      className={cn(
        "bg-white rounded-lg border border-gray-200 hover:shadow-md transition-all group relative overflow-hidden",
        isUpdating && "opacity-70 pointer-events-none",
        className,
      )}
    >
      {/* Actions slot (for landlord menu) */}
      {actions}

      {/* Card as link */}
      <Link href={linkHref} target={linkTarget} className="block">
        {CardContent}
      </Link>
      {variant === "public" && (
        <button
          type="button"
          data-part="save"
          onClick={handleSave}
          className={cn(
            "absolute top-2 right-2 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full transition-all z-10",
            isSaved
              ? "bg-orange-500 text-gray-900 shadow-md"
              : "bg-white/90 text-gray-500 hover:bg-white hover:text-orange-500 shadow-sm",
          )}
          aria-pressed={isSaved}
          aria-label={isSaved ? "Remove from saved" : "Save property"}
        >
          <Heart className={cn("w-4 h-4", isSaved && "fill-current")} />
        </button>
      )}
    </div>
  );
}

// =============================================================================
// SKELETON
// =============================================================================

export function ListingCardSkeleton() {
  return (
    <div className="bg-white rounded-lg border border-gray-200 overflow-hidden animate-pulse">
      <div className="aspect-[16/10] bg-gray-200" />
      <div className="p-4">
        <div className="flex justify-between items-center mb-3">
          <div className="h-5 bg-gray-200 rounded w-1/3" />
          <div className="h-4 bg-gray-200 rounded w-16" />
        </div>
        <div className="h-4 bg-gray-200 rounded w-full mb-2" />
        <div className="h-4 bg-gray-200 rounded w-2/3 mb-3" />
        <div className="h-3 bg-gray-200 rounded w-1/2 mb-3" />
        <div className="flex gap-3 pt-3 border-t border-gray-100">
          <div className="h-3 bg-gray-200 rounded w-10" />
          <div className="h-3 bg-gray-200 rounded w-10" />
          <div className="flex-1" />
          <div className="h-3 bg-gray-200 rounded w-12" />
        </div>
      </div>
    </div>
  );
}
