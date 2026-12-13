/**
 * Booking Request Page
 *
 * Server component that resolves the provider service → service → service_type
 * chain, fetches the customer's saved locations, and renders the multi-step
 * BookingRequestForm client component.
 *
 * URL: /services/provider/[id]/request?service=[providerServiceId]
 */

import { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { RequestOpenSignal } from "@/lib/analytics/use-analytics";
import { ProviderTouchView } from "@/lib/analytics/use-provider-touch";
import { createClient } from "@/lib/supabase/server";
import { getVisitFields } from "@/lib/booking-time";
import { weeklyLaundryServiceSlug } from "@/lib/booking/weekly-laundry";
import { weeklyLaundryEnabled } from "@/lib/services/weekly-laundry";
import { isCommercialLaundryOffer } from "@/lib/services/commercial-laundry-model";
import { getProviderByIdCached } from "@/lib/services/providers";
import { getServiceListingPrice } from "@/lib/services/listing-price";
import { getCategoryById } from "@/lib/constants";
import {
  BookingRequestForm,
  type ServiceInfo,
  type ProviderInfo,
} from "@/components/booking/BookingRequestForm";
import { CommercialLaundryRequestForm } from "@/components/booking/CommercialLaundryRequestForm";
import type { SavedLocation } from "@/components/booking/LocationPicker";
import { HomeNavbar } from "@/components/landing/HomeNavbar";
import { homeFont } from "@/components/landing/home-font";
import homeStyles from "@/components/landing/HomePage.module.css";
import styles from "@/components/booking/BookingRequestForm.module.css";

// =============================================================================
// TYPES
// =============================================================================

interface PageProps {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}

// =============================================================================
// METADATA
// =============================================================================

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { id } = await params;
  const { provider } = await getProviderByIdCached(id);

  return {
    title: provider
      ? `Request Service — ${provider.business_name} | MitaSafi`
      : "Request Service | MitaSafi",
    description: "Submit a service request to your chosen provider on MitaSafi.",
    robots: { index: false, follow: true },
  };
}

// =============================================================================
// PAGE
// =============================================================================

export default async function BookingRequestPage({
  params,
  searchParams,
}: PageProps) {
  const { id: providerId } = await params;
  const sp = await searchParams;
  const providerServiceId = typeof sp.service === "string" ? sp.service : null;

  // ── 1. Authenticate ──
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect(
      `/login?redirectTo=${encodeURIComponent(
        `/services/provider/${providerId}/request${providerServiceId ? `?service=${providerServiceId}` : ""}`
      )}`
    );
  }

  // ── 2. Parallel fetch: provider + saved locations ──
  // Both only depend on auth being complete, not on each other.
  const [providerResult, savedLocationsRaw] = await Promise.all([
    getProviderByIdCached(providerId),
    supabase
      .from("locations")
      .select("id, label, address_line1, area, city")
      .eq("user_id", user.id)
      .eq("is_saved", true)
      .order("created_at", { ascending: false })
      .limit(10)
      .then((r) => r.data),
  ]);

  const { provider, error: providerError } = providerResult;

  if (providerError || !provider) {
    notFound();
  }

  // Prevent self-booking
  if (provider.user_id === user.id) {
    redirect(`/services/provider/${providerId}`);
  }

  // ── 3. Resolve the selected service ──
  // If no service param, use the first active provider_service
  const activeServices = (provider.services || []).filter((ps) => ps.is_active);

  if (activeServices.length === 0) {
    notFound();
  }

  const selectedPs = providerServiceId
    ? activeServices.find((ps) => ps.id === providerServiceId)
    : activeServices[0];

  if (!selectedPs) {
    notFound();
  }

  const { data: serviceRow } = await supabase
    .from("services")
    .select("id, name, slug, service_capabilities(min_booking_notice_hours)")
    .eq("id", selectedPs.service_id)
    .single();

  if (!serviceRow) {
    notFound();
  }

  // Build custom pricing info
  const pricing = getServiceListingPrice(selectedPs.custom_pricing);

  // Determine if provider's category supports emergency
  const firstCategoryId = provider.categories?.[0];
  const categoryConfig = firstCategoryId ? getCategoryById(firstCategoryId) : null;

  const serviceInfo: ServiceInfo = {
    providerServiceId: selectedPs.id,
    name: selectedPs.service?.name || serviceRow.name || "Service",
    pricing,
  };

  const providerInfo: ProviderInfo = {
    id: provider.id,
    businessName: provider.business_name,
    isEmergencyAvailable: categoryConfig?.isEmergencyAvailable ?? false,
  };

  // ── 4. Map saved locations ──
  const savedLocations: SavedLocation[] = savedLocationsRaw ?? [];
  const commercialLaundry = isCommercialLaundryOffer(serviceRow.slug);
  const dateToday = getVisitFields(new Date()).date;
  const noticeHours = serviceRow.service_capabilities?.min_booking_notice_hours;

  // ── 5. Render ──
  return (
    <div className={`${homeFont.variable} ${homeStyles.home} ${styles.page}`}>
      <a className={homeStyles.skipLink} href="#request-form">Skip to request form</a>
      <HomeNavbar activePage="services" showBookings />
      <header className={styles.pageHead}>
        <div className={styles.wrap}>
          <Link href={`/services/provider/${provider.id}/service/${selectedPs.id}`} className={styles.link}>
            <ArrowLeft size={17} aria-hidden="true" /> Back to service
          </Link>
          <h1>
            {commercialLaundry
              ? "Request a commercial laundry quote"
              : pricing.type === "quote_only"
                ? "Request a quote"
                : "Request service"}
          </h1>
        </div>
      </header>

      <main id="request-form" tabIndex={-1} className={styles.wrap}>
        <RequestOpenSignal key={selectedPs.id} />
        <ProviderTouchView key={`reach-${selectedPs.id}`} providerId={provider.id} metric="request_form_open" />
        {commercialLaundry ? (
          <CommercialLaundryRequestForm
            providerServiceId={serviceInfo.providerServiceId}
            serviceName={serviceInfo.name}
            providerName={providerInfo.businessName}
            savedLocations={savedLocations}
            dateToday={dateToday}
            noticeHours={Math.max(noticeHours ?? 0, 0)}
          />
        ) : (
          <BookingRequestForm
            service={serviceInfo}
            provider={providerInfo}
            savedLocations={savedLocations}
            dateToday={dateToday}
            weeklyLaundryAvailable={serviceRow.slug === weeklyLaundryServiceSlug && weeklyLaundryEnabled()}
            weeklyLaundryNoticeHours={Math.max(noticeHours ?? 0, 24)}
          />
        )}
      </main>
    </div>
  );
}
