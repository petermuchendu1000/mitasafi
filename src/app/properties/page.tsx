import type { Metadata } from "next";
import Link from "next/link";
import { Footer } from "@/components/landing";
import { HomeIcon } from "@/components/landing/HomeIcons";
import { HomeNavbar } from "@/components/landing/HomeNavbar";
import { homeFont } from "@/components/landing/home-font";
import homeStyles from "@/components/landing/HomePage.module.css";
import { ListingsGrid, SearchFilters } from "@/components/browse";
import {
  demandArea,
  demandBudget,
  demandCategory,
} from "@/lib/analytics/demand";
import { SearchResultSignal } from "@/lib/analytics/use-analytics";
import { DemandResultSignal } from "@/lib/analytics/use-demand";
import { searchListings, type SearchParams } from "@/lib/listings/search";
import { resolveListingLocationMatches } from "@/lib/listings/location";
import { parseLocationAreaValues } from "@/lib/locations/criteria";
import { parseSearchBedroomRange } from "@/lib/listings/search-bedrooms";
import { createClient } from "@/lib/supabase/server";
import { areaLabel, findMarketplaceArea } from "@/lib/site/marketplace";
import { findPlace } from "@/lib/site/places";
import { siteUrl } from "@/lib/site/urls";
import styles from "./rentals.module.css";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const keywordLength = 160;

export async function generateMetadata({
  searchParams,
}: PageProps): Promise<Metadata> {
  const params = await searchParams;
  const isSale = params.intent === "sale";
  const title = isSale
    ? "Houses & Land for Sale in Kenya | MitaSafi"
    : "Apartments, Bedsitters & Houses for Rent in Kenya | MitaSafi";
  const description = isSale
    ? "Browse homes and residential land for sale across Kenya by town, neighbourhood, budget and bedroom count. Save searches and ask the MitaSafi team about a property."
    : "Browse rental homes across Kenya by town, neighbourhood, rent and bedroom count. Save listings and contact landlords about availability and viewings.";
  const canonical = siteUrl(isSale ? "/properties?intent=sale" : "/properties");
  return {
    title,
    description,
    keywords: null,
    alternates: { canonical },
    openGraph: { title, description, type: "website", url: canonical },
  };
}

interface PageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function numeric(value: string | string[] | undefined) {
  if (typeof value !== "string" || !/^\d+$/.test(value)) return undefined;
  const number = Number(value);
  return Number.isSafeInteger(number) ? number : undefined;
}

export default async function BrowsePropertiesPage({
  searchParams,
}: PageProps) {
  const params = await searchParams;
  const isSale = params.intent === "sale";
  const location = findPlace(
    typeof params.location === "string" ? params.location : undefined,
  );
  const { minBedrooms, maxBedrooms } = parseSearchBedroomRange(params);
  const selectedAreas = parseLocationAreaValues(
    typeof params.area === "string" ? params.area : undefined,
  );
  const priceRange =
    typeof params.price === "string"
      ? /^(\d+)(?:-(\d+)|\+)$/.exec(params.price)
      : null;
  const criteria: SearchParams = {
    intent: isSale ? "sale" : "rent",
    area: selectedAreas.length === 1 ? selectedAreas[0] : undefined,
    areas: selectedAreas.length > 1 ? selectedAreas : undefined,
    locationKey: location?.canonical_key,
    locationAreas: location?.areas,
    currency: params.currency === "KES" ? "KES" : undefined,
    residentialOnly: params.residential === "1",
    propertyType: typeof params.type === "string" ? params.type : undefined,
    minBedrooms,
    maxBedrooms,
    minPrice: numeric(params.minPrice) ?? numeric(priceRange?.[1]),
    maxPrice: numeric(params.maxPrice) ?? numeric(priceRange?.[2]),
    verified: params.verified === "true",
    availableNow: params.available === "true",
    hasTour: params.tour === "true",
    query:
      typeof params.q === "string"
        ? params.q.trim().slice(0, keywordLength).trim() || undefined
        : undefined,
    sortBy:
      params.sort === "price_low" ||
      params.sort === "price_high" ||
      params.sort === "popular"
        ? params.sort
        : "newest",
    page: Math.max(numeric(params.page) ?? 1, 1),
    limit: 12,
  };

  const supabase = await createClient();
  const [
    {
      data: { user },
    },
    result,
  ] = await Promise.all([
    supabase.auth.getUser(),
    searchListings(criteria, supabase),
  ]);
  const userAuth = {
    isAuthenticated: Boolean(user),
    userId: user?.id,
    userEmail: user?.email,
    userPhone: user?.phone_confirmed_at ? user.phone : undefined,
  };

  const { areaMatches } = resolveListingLocationMatches(criteria);
  const serviceAreas = selectedAreas.map((area, index) =>
    areaMatches[index]?.match?.location.name ?? findMarketplaceArea(area) ?? area,
  );
  const locationName = location?.name ?? (serviceAreas.length
    ? serviceAreas.map((area) => areaLabel(area)).join(", ")
    : undefined);
  const serviceHref = {
    pathname: "/services/browse",
    query: {
      ...(location ? { location: location.slug } : {}),
      ...(serviceAreas.length ? { area: serviceAreas.join(",") } : {}),
    },
  };
  const measuresDemand =
    !isSale &&
    criteria.page === 1 &&
    Boolean(
      criteria.query ||
      selectedAreas.length > 0 ||
      location ||
      criteria.propertyType?.trim() ||
      criteria.minBedrooms !== undefined ||
      criteria.maxBedrooms !== undefined ||
      criteria.minPrice !== undefined ||
      criteria.maxPrice !== undefined ||
      criteria.verified ||
      criteria.availableNow ||
      criteria.hasTour,
    );

  return (
    <div className={`${homeFont.variable} ${homeStyles.home} ${styles.page}`}>
      <a href="#rental-results" className={homeStyles.skipLink}>
        Skip to {isSale ? "property" : "rental"} results
      </a>
      <HomeNavbar activePage={isSale ? "find-my-home" : "rentals"} />
      <main>
        <section className={styles.intro} aria-labelledby="rentals-title">
          <div className={styles.wrap}>
            <nav className={styles.breadcrumb} aria-label="Breadcrumb">
              <Link href="/">Home</Link>
              <span aria-hidden="true">/</span>
              <span aria-current="page">{isSale ? "Buy" : "Rentals"}</span>
            </nav>
            <div className={styles.introLayout}>
              <div className={styles.introText}>
                <h1 id="rentals-title">
                  {locationName
                    ? isSale
                      ? `Properties for sale in ${locationName}`
                      : `Rentals in ${locationName}`
                    : isSale
                      ? "Find a home or land to buy in Kenya"
                      : "Find your next home in Kenya"}
                </h1>
                <p>
                  {isSale
                    ? "Browse houses, apartments and residential land for sale."
                    : "Browse apartments, bedsitters and houses for rent."}
                </p>
              </div>
              <form
                action="/properties"
                method="GET"
                className={styles.search}
                role="search"
                aria-label={isSale ? "Search properties for sale" : "Search rentals"}
              >
                {Object.entries(params).map(([key, value]) =>
                  key !== "q" &&
                  key !== "page" &&
                  typeof value === "string" &&
                  value ? (
                    <input key={key} type="hidden" name={key} value={value} />
                  ) : null,
                )}
                <HomeIcon name="search" size={21} />
                <label className={styles.srOnly} htmlFor="rental-keyword">
                  Neighbourhood or keyword
                </label>
                <input
                  key={criteria.query}
                  id="rental-keyword"
                  name="q"
                  type="search"
                  defaultValue={criteria.query}
                  placeholder="Neighbourhood or keyword"
                  enterKeyHint="search"
                  maxLength={keywordLength}
                />
                <button type="submit" className={styles.primary}>
                  Search
                </button>
              </form>
            </div>
          </div>
        </section>

        <div className={styles.wrap}>
          <SearchFilters />
          {!isSale && !result.error && criteria.page === 1 && criteria.query && (
            <SearchResultSignal surface="rentals" found={result.total > 0} />
          )}
          {measuresDemand && (
            <DemandResultSignal
              observation={{
                market: "rentals",
                area: demandArea(
                  location?.slug,
                  selectedAreas.length ? selectedAreas : undefined,
                ),
                category: demandCategory("rentals", criteria.propertyType),
                budget: demandBudget(criteria.minPrice, criteria.maxPrice),
                outcome: result.error
                  ? "unavailable"
                  : result.total > 0
                    ? "matches"
                    : "no_matches",
              }}
            />
          )}
          <ListingsGrid
            {...result}
            criteria={criteria}
            location={location}
            userAuth={userAuth}
          />
          <section
            className={styles.resources}
            aria-labelledby="rental-resources"
          >
            <h2 id="rental-resources" className={styles.srOnly}>
              {isSale ? "Buying resources" : "Rental resources"}
            </h2>
            <Link href={isSale ? "/find-my-home/buy" : "/find"}>
              <HomeIcon name="pin" size={23} />
              <span>
                <strong>{isSale ? "Buy a home or land" : "Explore places"}</strong>
                <small>
                  {isSale
                    ? "Set your buying criteria and get matched."
                    : "Find rentals by town or neighbourhood."}
                </small>
              </span>
              <HomeIcon name="arrow" size={17} />
            </Link>
            <Link href={isSale ? { pathname: "/find-my-home/buy", query: params } : "/guides/tenants"}>
              <HomeIcon name="key" size={23} />
              <span>
                <strong>{isSale ? "Review your buying criteria" : "Tenant guide"}</strong>
                <small>
                  {isSale
                    ? "Change your budget, location or property type."
                    : "What to ask before you rent."}
                </small>
              </span>
              <HomeIcon name="arrow" size={17} />
            </Link>
            <Link href={serviceHref}>
              <HomeIcon name="tools" size={23} />
              <span>
                <strong>
                  {locationName
                    ? `Home services in ${locationName}`
                    : "Find home services"}
                </strong>
                <small>Find movers, cleaners and repair pros.</small>
              </span>
              <HomeIcon name="arrow" size={17} />
            </Link>
          </section>
        </div>
      </main>
      <Footer />
    </div>
  );
}
