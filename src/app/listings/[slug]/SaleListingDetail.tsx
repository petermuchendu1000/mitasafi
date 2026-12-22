import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { Footer } from "@/components/landing";
import { HomeIcon } from "@/components/landing/HomeIcons";
import { HomeNavbar } from "@/components/landing/HomeNavbar";
import homeStyles from "@/components/landing/HomePage.module.css";
import {
  ListingDetails,
  ListingGallery,
  ListingMap,
  SimilarListings,
} from "@/components/listings";
import { HomeJourneyLeadForm } from "@/components/find-my-home/HomeJourneyLeadForm";
import { formatCurrency } from "@/components/shared/listing-types";
import { listingPrice } from "@/lib/listings/intent";
import { tourPublicUrl } from "@/lib/listings/tour";
import type { Listing, ListingCard } from "@/lib/listings/types";
import { findPlace } from "@/lib/site/places";
import styles from "./listing-detail.module.css";

interface SaleListingDetailProps {
  listing: Listing;
  similarListings: ListingCard[];
  userName?: string;
  userEmail?: string;
  userPhone?: string;
}

function placeSlug(value: string) {
  return value.toLowerCase().replace(/[’']/g, "").trim().replace(/\s+/g, "-");
}

export function SaleListingDetail({
  listing,
  similarListings,
  userName,
  userEmail,
  userPhone,
}: SaleListingDetailProps) {
  const isUnavailable = listing.status !== "active";
  const price = listingPrice(listing);
  const areaPlace = findPlace(placeSlug(listing.area));
  const locationText = Array.from(
    new Set([listing.area, listing.city].filter(Boolean)),
  ).join(", ");
  const saleLocation = areaPlace
    ? { location: areaPlace.slug }
    : { area: listing.area };

  return (
    <div className={`${homeStyles.home} ${styles.page}`}>
      <a href="#listing-main" className={homeStyles.skipLink}>Skip to listing</a>
      <HomeNavbar activePage="find-my-home" />
      <main id="listing-main" tabIndex={-1}>
        <header className={styles.intro}>
          <div className={styles.wrap}>
            <nav className={styles.breadcrumb} aria-label="Property sale navigation">
              <Link href="/properties?intent=sale">
                <ChevronLeft size={17} aria-hidden="true" /> Buy
              </Link>
              {listing.area && (
                <Link
                  className={styles.areaCrumb}
                  href={{ pathname: "/properties", query: { intent: "sale", ...saleLocation } }}
                >
                  {listing.area}
                </Link>
              )}
            </nav>
            <div className={styles.heading}>
              <p className="mb-2 inline-flex rounded-full bg-brand-50 px-3 py-1 text-sm font-semibold text-brand-800">
                For sale
              </p>
              <h1>{listing.title}</h1>
              <div className={styles.meta}>
                {locationText && (
                  <p><HomeIcon name="pin" size={19} />{locationText}</p>
                )}
                {listing.is_verified && (
                  <p className={styles.verified}>
                    <HomeIcon name="shield" size={19} /> Verified listing
                  </p>
                )}
              </div>
            </div>
          </div>
        </header>

        <div className={styles.wrap}>
          {isUnavailable && (
            <div className={styles.notice} role="status">
              <HomeIcon name="home" size={20} />
              <p>
                <strong>This property is no longer available.</strong>{" "}
                You can browse other properties for sale or start a new alert.
              </p>
            </div>
          )}
          <div className={styles.layout}>
            <div className={styles.media}>
              <ListingGallery
                key={listing.id}
                photos={listing.photos}
                title={listing.title}
                coverPhoto={listing.cover_photo}
                tour={
                  listing.tour_path
                    ? {
                        src: tourPublicUrl(listing.tour_path),
                        durationSeconds: listing.tour_duration_seconds,
                        sizeBytes: listing.tour_size_bytes,
                      }
                    : null
                }
              />
            </div>
            <aside className={styles.pricing} aria-label="Purchase price and next steps">
              <section className="rounded-xl border border-gray-200 bg-white p-5">
                <p className="text-sm font-semibold text-gray-600">Purchase price</p>
                <p className="mt-1 text-2xl font-bold text-gray-950">
                  {price === null ? "Price on request" : formatCurrency(price, listing.currency)}
                </p>
                <p className="mt-2 text-sm leading-relaxed text-gray-600">
                  Ask the MitaSafi team about viewings, ownership documents and
                  next steps. No rental deposit or monthly payment applies.
                </p>
                {isUnavailable ? (
                  <Link href="/properties?intent=sale" className="action-primary mt-5 inline-flex min-h-11 w-full items-center justify-center rounded-lg px-4 py-2 text-sm font-semibold">
                    Browse properties for sale
                  </Link>
                ) : (
                  <a href="#property-enquiry" className="action-primary mt-5 inline-flex min-h-11 w-full items-center justify-center rounded-lg px-4 py-2 text-sm font-semibold">
                    Ask the property team
                  </a>
                )}
              </section>
            </aside>
            <div className={styles.info}>
              <section aria-label="Property details">
                <ListingDetails listing={listing} className={styles.details} />
              </section>
              <ListingMap
                className={styles.location}
                latitude={listing.latitude}
                longitude={listing.longitude}
                address={listing.address}
                area={listing.area}
                city={listing.city}
                landmarks={listing.landmarks}
                buildingName={listing.hide_exact_address ? null : listing.building_name}
                hideExactAddress={listing.hide_exact_address}
              />
            </div>
          </div>

          {!isUnavailable && (
            <div id="property-enquiry" className="mx-auto mt-8 max-w-2xl scroll-mt-6">
              <HomeJourneyLeadForm
                leadType="property"
                intent="sale"
                listingId={listing.id}
                listingTitle={listing.title}
                criteria={{
                  intent: "sale",
                  propertyType: listing.property_type,
                  location: areaPlace?.slug ?? "",
                  area: listing.area,
                }}
                userName={userName}
                userEmail={userEmail}
                userPhone={userPhone}
              />
            </div>
          )}

          <SimilarListings
            listings={similarListings}
            currentArea={listing.area}
            intent="sale"
            className={styles.similar}
          />
          <section className={styles.resources} aria-label="Buying resources">
            <Link href="/find-my-home/buy">
              <HomeIcon name="search" size={23} />
              <span>Start a new buying search</span>
              <HomeIcon name="arrow" size={17} />
            </Link>
            <Link href="/properties?intent=sale">
              <HomeIcon name="home" size={23} />
              <span>All properties for sale</span>
              <HomeIcon name="arrow" size={17} />
            </Link>
          </section>
        </div>
      </main>
      <Footer />
    </div>
  );
}

export default SaleListingDetail;
