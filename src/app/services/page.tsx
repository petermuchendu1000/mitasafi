/**
 * Services Landing Page — `/services`
 *
 * Primary entry point for customers seeking home services and
 * the primary recruitment funnel for service providers.
 *
 * This is NOT the marketplace browser (that's `/services/browse`).
 * This is the hook — the first impression that converts a Google
 * searcher into a MitaSafi user.
 *
 * @see SERVICES_LANDING_PAGE_SPECIFICATION.md for the full blueprint.
 *
 * Sections are assembled incrementally per milestones SLP-3 through SLP-12.
 */

import type { Metadata } from "next";
import Link from "next/link";
import { Footer } from "@/components/landing/Footer";
import {
  ServicesNavbar,
  ServicesHero,
  ServicesTrustBar,
  ServicesCategoryGrid,
  ServicesFeaturedProviders,
  ServicesAreaCoverage,
  ServicesFAQ,
} from "@/components/services-landing";
import { Suspense } from "react";
import { SITE_URL, siteUrl } from "@/lib/site/urls";
import styles from "./services-landing.module.css";

// =============================================================================
// SEO METADATA (§5 of SERVICES_LANDING_PAGE_SPECIFICATION)
// =============================================================================

const title = "Home Services in Kenya | Movers, Cleaners & Fundis | MitaSafi";
const description = "Search for movers, cleaners, plumbers and electricians by town or county in Kenya. Compare profiles and request a quote or booking where available.";

export const metadata: Metadata = {
  title,
  description,
  openGraph: {
    title,
    description,
    type: "website",
    locale: "en_KE",
    url: siteUrl("/services"),
    siteName: "MitaSafi",
    // OG image auto-resolved from opengraph-image.tsx
  },
  twitter: {
    card: "summary_large_image",
    title,
    description,
    // Twitter image auto-resolved from opengraph-image.tsx
    site: "@mitasafi",
  },
  alternates: {
    canonical: siteUrl("/services"),
  },
  robots: {
    index: true,
    follow: true,
  },
};

// =============================================================================
// JSON-LD STRUCTURED DATA
// =============================================================================

const webPageJsonLd = {
  "@context": "https://schema.org",
  "@type": "WebPage",
  name: title,
  url: siteUrl("/services"),
  description,
};

const professionalServiceJsonLd = {
  "@context": "https://schema.org",
  "@type": "Organization",
  "@id": siteUrl("/#organization"),
  name: "MitaSafi",
  url: SITE_URL,
  description:
    "Kenyan marketplace for rentals and home service providers.",
  areaServed: { "@type": "Country", name: "Kenya" },
};

// =============================================================================
// PAGE COMPONENT
// =============================================================================

export default function ServicesLandingPage() {
  return (
    <>
      {/* JSON-LD Structured Data */}
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(webPageJsonLd),
        }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(professionalServiceJsonLd),
        }}
      />

      {/* Skip-to-content link — keyboard accessible, visible on focus */}
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:z-[100] focus:top-4 focus:left-4 focus:bg-white focus:px-4 focus:py-2 focus:rounded-lg focus:shadow-lg focus:text-gray-900 focus:text-sm focus:font-medium"
      >
        Skip to main content
      </a>

      {/* SLP-3: ServicesNavbar (fixed position — renders outside main flow) */}
      <ServicesNavbar />

      <main id="main-content" className="min-h-screen" tabIndex={-1}>
        <ServicesHero />
        <ServicesCategoryGrid />
        <Suspense
          fallback={
            <p className={styles.featuredLoading} role="status">
              Loading featured providers…
            </p>
          }
        >
          <ServicesFeaturedProviders />
        </Suspense>
        <ServicesAreaCoverage />
        <Suspense fallback={null}>
          <ServicesTrustBar />
        </Suspense>
        <ServicesFAQ />
        <aside className={styles.partner} aria-label="For service providers">
          <h2>Offer home services?</h2>
          <Link href="/service-providers">See how to join MitaSafi</Link>
        </aside>
      </main>

      <Footer />
    </>
  );
}
