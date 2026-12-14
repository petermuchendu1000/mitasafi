/**
 * Saved Listings Page
 *
 * Displays user's saved/favorited properties from local storage.
 * Clean, professional design - no banners or distracting UI elements.
 *
 * REALTIME UPDATES:
 * Uses WebSocket subscription to receive instant notifications when
 * any saved listing's status changes (rented, paused, deleted).
 */

"use client";

import { useState, useEffect, useCallback, useMemo } from "react";
import Link from "next/link";
import { Heart, ArrowRight, Wifi, WifiOff, Bell } from "lucide-react";
import { Navbar, Footer } from "@/components/landing";
import { Container } from "@/components/ui";
import {
  ListingCard,
  ListingCardSkeleton,
  type ListingCardData,
} from "@/components/shared";
import { UnavailableListingModal } from "@/components/listings/UnavailableListingModal";
import type { ListingCard as LegacyListingCard } from "@/lib/listings/types";
import { addNotification } from "@/lib/notifications";
import { useUnreadNotificationCount } from "@/hooks/useUnreadNotificationCount";
import { useSignedIn } from "@/hooks/useSignedIn";
import {
  useRealtimeListingStatus,
  type ListingStatusUpdate,
} from "@/hooks/useRealtimeListingStatus";
import { cn } from "@/lib/utils";
import { fetchSavedListingCards } from "@/lib/saved-listings/batch";
import {
  readSavedListings,
  writeSavedListings,
  type SavedListing,
} from "@/lib/saved-listings/store";
import { useSavedListings } from "@/lib/saved-listings/useSavedListings";

/**
 * Transform legacy ListingCard to shared ListingCardData format
 */
function transformToCardData(listing: LegacyListingCard): ListingCardData {
  return {
    id: listing.id,
    title: listing.title,
    property_type: listing.property_type,
    area: listing.area,
    city: listing.city,
    rent_amount: listing.rent_amount,
    currency: listing.currency || "KES",
    cover_photo: listing.cover_photo,
    photos: undefined,
    is_verified: listing.is_verified,
    available_now: listing.available_now,
    published_at: listing.published_at,
    created_at: listing.published_at || new Date().toISOString(),
    status:
      (listing.status as "active" | "paused" | "rented" | "draft") || "active",
    views_count: 0,
    inquiries_count: 0,
    bedrooms: listing.bedrooms,
    bathrooms: listing.bathrooms,
    size_sqft: listing.size_sqft ?? null,
    listing_category: listing.listing_category ?? "residential",
    commercial_type: listing.commercial_type ?? null,
    size_sqm: listing.size_sqm ?? null,
    workstation_capacity: listing.workstation_capacity ?? null,
    building_grade: listing.building_grade ?? null,
    seating_capacity: listing.seating_capacity ?? null,
    frontage_width_m: listing.frontage_width_m ?? null,
    clear_height_m: listing.clear_height_m ?? null,
    loading_docks: listing.loading_docks ?? null,
    parking_spaces_count: listing.parking_spaces_count ?? null,
    room_count: listing.room_count ?? null,
    plot_size_acres: listing.plot_size_acres ?? null,
  };
}

export default function SavedListingsPage() {
  // The list is a subscription, not a copy. Two effects are gone: a mount effect that
  // seeded state from storage (the reported setState) and a second that subscribed and
  // re-seeded it on every change. See lib/saved-listings/useSavedListings.ts.
  const savedIds = useSavedListings();
  const [listings, setListings] = useState<LegacyListingCard[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  // Subscribed, not copied. This was state written from a mount effect and again from
  // the realtime handler below; both were restatements of what lib/notifications owns.
  const notificationCount = useUnreadNotificationCount();

  const [alertListingId, setAlertListingId] = useState<string | null>(null);
  const unavailableListing = listings.find(
    (listing) => listing.id === alertListingId,
  );
  const isSignedIn = useSignedIn();

  // Build map of last known statuses for realtime comparison
  const lastKnownStatuses = useMemo(() => {
    const map = new Map<string, string>();
    savedIds.forEach((s) => {
      if (s.lastKnownStatus) {
        map.set(s.listingId, s.lastKnownStatus);
      }
    });
    return map;
  }, [savedIds]);

  // Get listing IDs for realtime subscription
  const listingIdsToMonitor = useMemo(
    () => savedIds.map((s) => s.listingId),
    [savedIds],
  );

  // Realtime subscription for listing status changes
  const { isConnected: isRealtimeConnected } = useRealtimeListingStatus({
    listingIds: listingIdsToMonitor,
    lastKnownStatuses,
    autoNotify: true, // Automatically adds to notification system
    onStatusChange: (update: ListingStatusUpdate) => {
      // Update the listings state with new status
      // Cast to match LegacyListingCard status type
      const newStatus = update.status as LegacyListingCard["status"];
      setListings((prev) =>
        prev.map((listing) =>
          listing.id === update.id
            ? { ...listing, status: newStatus }
            : listing,
        ),
      );
      if (update.status !== "paused" && update.status !== "rented") {
        setAlertListingId((current) =>
          current === update.id ? null : current,
        );
      }

      // Update saved IDs with new status.
      //
      // This was a bare localStorage.setItem inside a setSavedIds updater, with a
      // comment explaining that writeSavedListings could not be used because its
      // notification would re-enter the subscription and the two would feed each other.
      // That was true of the code as written, and the cause was the `[...]` spread in
      // the subscription: it discarded the store's cached reference, so every notify
      // produced a new array and another render. Reading through useSavedListings keeps
      // the cached reference, so a notify that changes nothing compares equal and
      // stops. The write can therefore notify, which is what makes the Navbar count and
      // the cards agree with this page.
      writeSavedListings(
        readSavedListings().map((s) =>
          s.listingId === update.id
            ? { ...s, lastKnownStatus: update.status }
            : s,
        ),
      );
    },
  });

  // The mount effect that used to be here is gone entirely. It read two client-only
  // stores into state, and removing the first setState only exposed the second — which
  // is this rule's defining behaviour: it reports the FIRST synchronous setState in an
  // effect, not every one, so clearing a site can uncover the next.
  //
  // Check for status changes and create notifications
  const checkStatusChanges = useCallback(
    (
      // readonly: this is the store's cached snapshot, which React compares by
      // reference. The body already copies it before changing anything.
      savedList: readonly SavedListing[],
      fetchedListings: LegacyListingCard[],
    ) => {
      const updatedSaved = [...savedList];
      let hasChanges = false;

      const fetchedById = new Map(
        fetchedListings.map((listing) => [listing.id, listing]),
      );

      // Check each saved listing
      savedList.forEach((saved, index) => {
        const listing = fetchedById.get(saved.listingId);

        if (listing) {
          // Get current and previous status
          const previousStatus = saved.lastKnownStatus || "active"; // Default to active for old saved items
          const currentStatus = listing.status || "active";

          // Check for status changes (only notify if actually changed)
          if (previousStatus !== currentStatus) {
            // Determine notification type
            let notificationType: "rented" | "paused" | "deleted" | "resumed" =
              "paused";
            if (currentStatus === "rented") notificationType = "rented";
            else if (currentStatus === "paused") notificationType = "paused";
            else if (currentStatus === "active" && previousStatus !== "active")
              notificationType = "resumed";

            // Create notification
            addNotification({
              listingId: listing.id,
              listingTitle: listing.title,
              type: notificationType,
              timestamp: Date.now(),
            });

            // Update stored status
            updatedSaved[index] = { ...saved, lastKnownStatus: currentStatus };
            hasChanges = true;
          } else if (!saved.lastKnownStatus) {
            // First time seeing this listing, just record the status without notification
            updatedSaved[index] = { ...saved, lastKnownStatus: currentStatus };
            hasChanges = true;
          }
        } else {
          // Listing was deleted by landlord
          if (saved.lastKnownStatus !== "deleted") {
            // Create notification for deletion
            addNotification({
              listingId: saved.listingId,
              listingTitle: `Saved property`,
              type: "deleted",
              timestamp: Date.now(),
            });
            updatedSaved[index] = { ...saved, lastKnownStatus: "deleted" };
            hasChanges = true;
          }
        }
      });

      // Remove deleted listings from saved
      const cleanedSaved = updatedSaved.filter(
        (s) => s.lastKnownStatus !== "deleted",
      );

      if (hasChanges) {
        // Writing through the store notifies as part of the write, so neither the
        // dispatchEvent that used to follow this line nor the setSavedIds that mirrored
        // it into component state is needed: useSavedListings picks it up.
        writeSavedListings(cleanedSaved);
      }
    },
    [],
  );

  // Fetch listing details for saved IDs
  useEffect(() => {
    const controller = new AbortController();
    const isOutdated = () =>
      controller.signal.aborted || readSavedListings() !== savedIds;

    const fetchListings = async () => {
      if (savedIds.length === 0) {
        setListings([]);
        setError(null);
        setIsLoading(false);
        return;
      }

      setIsLoading(true);
      setError(null);

      try {
        const ids = savedIds.map((s) => s.listingId);
        const fetchedListings = await fetchSavedListingCards(
          ids,
          controller.signal,
        );
        if (isOutdated()) return;

        setListings(fetchedListings);
        setIsLoading(false);
        checkStatusChanges(savedIds, fetchedListings);
      } catch {
        if (isOutdated()) return;
        setError("Couldn’t load all saved properties.");
        setIsLoading(false);
        controller.abort();
      }
    };

    void fetchListings();
    return () => controller.abort();
  }, [savedIds, checkStatusChanges, loadAttempt]);

  // The effect that used to live here subscribed to the store and called
  // setSavedIds([...readSavedListings()]). useSavedListings does the subscribing now,
  // and does it without the spread. Its predecessor's own comment is worth keeping
  // because it records a real bug that was fixed here earlier: the "storage" listener
  // was added anonymously and removed by a different reference, so it outlived every
  // visit to this page. subscribeSavedListings removes exactly what it adds, and that
  // symmetry is asserted in lib/saved-listings/__tests__/store.test.ts.

  const savedCount = savedIds.length;
  const savedListingIds = new Set(listingIdsToMonitor);
  const visibleListings = listings.filter(({ id }) => savedListingIds.has(id));

  return (
    <>
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[70] focus:rounded-md focus:bg-white focus:px-4 focus:py-3 focus:font-semibold focus:text-brand-800"
      >
        Skip to content
      </a>
      <Navbar />
      <main
        id="main-content"
        tabIndex={-1}
        className="min-h-screen bg-gray-50 pt-16 focus:outline-none lg:pt-20"
      >
        <header className="border-b border-gray-200 bg-white py-7 sm:py-10">
          <Container>
            <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
              <div>
                <h1 className="text-3xl font-bold tracking-tight text-gray-950 sm:text-4xl">
                  Saved properties
                </h1>
                {savedCount > 0 && (
                  <p className="mt-2 text-sm text-gray-600">
                    {savedCount} {savedCount === 1 ? "property" : "properties"}
                  </p>
                )}
              </div>
              {listingIdsToMonitor.length > 0 && (
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm font-medium">
                  {notificationCount > 0 && (
                    <p className="inline-flex items-center gap-1.5 text-gray-700">
                      <Bell aria-hidden="true" size={16} />
                      <span>
                        {notificationCount} unread{" "}
                        {notificationCount === 1 ? "update" : "updates"}
                      </span>
                    </p>
                  )}
                  <p
                    className={cn(
                      "inline-flex items-center gap-1.5",
                      isRealtimeConnected ? "text-brand-800" : "text-gray-700",
                    )}
                    role="status"
                  >
                    {isRealtimeConnected ? (
                      <Wifi aria-hidden="true" size={16} />
                    ) : (
                      <WifiOff aria-hidden="true" size={16} />
                    )}
                    <span>
                      {isRealtimeConnected
                        ? "Live updates on"
                        : "Live updates unavailable"}
                    </span>
                  </p>
                </div>
              )}
            </div>
          </Container>
        </header>

        <section aria-label="Saved rental listings" className="py-6 sm:py-9">
          <Container>
            {error && (
              <div className="mb-5 flex flex-wrap items-center justify-between gap-x-4 rounded-lg border border-gray-200 bg-white px-4 py-2">
                <p className="text-sm text-gray-700" role="alert">
                  {error}
                </p>
                <button
                  type="button"
                  onClick={() => setLoadAttempt((attempt) => attempt + 1)}
                  className="min-h-11 font-semibold text-brand-800 underline-offset-4 hover:underline"
                >
                  Try again
                </button>
              </div>
            )}
            {isLoading && visibleListings.length === 0 ? (
              <>
                <p className="sr-only" role="status">
                  Loading saved properties…
                </p>
                <div
                  aria-hidden="true"
                  className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3"
                >
                  {Array.from({
                    length: Math.min(savedIds.length || 3, 6),
                  }).map((_, i) => (
                    <ListingCardSkeleton key={i} />
                  ))}
                </div>
              </>
            ) : visibleListings.length === 0 ? (
              error ? null : (
                <EmptyState />
              )
            ) : (
              <ul
                role="list"
                className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3"
              >
                {visibleListings.map((listing) => (
                  <li key={listing.id} className="min-w-0">
                    <ListingCard
                      listing={transformToCardData(listing)}
                      variant="public"
                    />
                    {(listing.status === "paused" ||
                      listing.status === "rented") && (
                      <button
                        type="button"
                        aria-label={`Notify me about ${listing.title}`}
                        className="mt-2 inline-flex min-h-11 items-center gap-1.5 rounded-md border border-gray-200 bg-white px-3 text-sm font-semibold text-brand-800 hover:bg-gray-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
                        onClick={() => setAlertListingId(listing.id)}
                      >
                        <Bell aria-hidden="true" size={16} /> Notify me
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Container>
        </section>
      </main>
      <Footer />

      {unavailableListing &&
        (unavailableListing.status === "paused" ||
          unavailableListing.status === "rented") && (
          <UnavailableListingModal
            isOpen
            onClose={() => setAlertListingId(null)}
            listing={{
              ...unavailableListing,
              status: unavailableListing.status,
            }}
            isAuthenticated={isSignedIn === true}
          />
        )}
    </>
  );
}

function EmptyState() {
  return (
    <div className="rounded-lg border border-gray-200 bg-white p-5 sm:p-8">
      <Heart aria-hidden="true" className="mb-3 text-brand-800" size={23} />
      <h2 className="text-xl font-bold tracking-tight text-gray-950">
        No saved properties yet
      </h2>
      <p className="mt-2 max-w-prose text-gray-600">
        Use the heart on a listing to keep it here while you compare rentals.
      </p>
      <Link
        href="/properties"
        className="action-primary mt-4 inline-flex min-h-11 items-center gap-2 rounded-md px-4 py-2 text-sm font-semibold"
      >
        Browse rentals <ArrowRight aria-hidden="true" size={16} />
      </Link>
    </div>
  );
}
