import type { Metadata } from "next";
import Link from "next/link";
import { Footer } from "@/components/landing";
import { HomeNavbar } from "@/components/landing/HomeNavbar";
import { homeFont } from "@/components/landing/home-font";
import homeStyles from "@/components/landing/HomePage.module.css";
import { RentHomeJourney } from "@/components/find-my-home/RentHomeJourney";
import { homeJourneyQuery, parseHomeJourneyRouteParams } from "@/lib/find-my-home/routes";
import { createClient } from "@/lib/supabase/server";
import { siteUrl } from "@/lib/site/urls";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const title = "Find a Rental in Kenya | MitaSafi";
const description =
  "Find rentals by neighbourhood, monthly rent, bedrooms and move-in timeline. Save rental alerts or ask the MitaSafi team for help.";

export const metadata: Metadata = {
  title,
  description,
  keywords: null,
  alternates: { canonical: siteUrl("/find-my-home/rent") },
  openGraph: {
    title,
    description,
    type: "website",
    url: siteUrl("/find-my-home/rent"),
  },
};

interface PageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

async function currentUser() {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    return user;
  } catch {
    return null;
  }
}

export default async function FindRentalPage({ searchParams }: PageProps) {
  const [params, user] = await Promise.all([searchParams, currentUser()]);
  const initialCriteria = parseHomeJourneyRouteParams(homeJourneyQuery(params), "rent");

  return (
    <div className={`${homeFont.variable} ${homeStyles.home} bg-gray-50`}>
      <a href="#rental-journey" className={homeStyles.skipLink}>Skip to the rental journey</a>
      <HomeNavbar activePage="find-my-home" />
      <main id="rental-journey" tabIndex={-1} className="px-4 py-10 sm:px-6 sm:py-14">
        <header className="mx-auto mb-8 max-w-3xl">
          <nav aria-label="Breadcrumb" className="mb-4 flex gap-2 text-sm text-gray-600">
            <Link href="/find-my-home" className="font-semibold text-brand-700 underline underline-offset-4">Find My Home</Link>
            <span aria-hidden="true">/</span>
            <span aria-current="page">Rent</span>
          </nav>
          <p className="mb-2 text-sm font-bold uppercase tracking-wide text-brand-700">Rent a home</p>
          <h1 className="text-3xl font-bold tracking-tight text-gray-950 sm:text-4xl">
            Find a rental that fits your monthly budget
          </h1>
          <p className="mt-3 text-base leading-relaxed text-gray-600">
            Choose a rental property, neighbourhood, monthly rent, bedrooms and
            move-in timeline. This journey is only for homes to rent.
          </p>
          <p className="mt-3 text-sm text-gray-600">
            Looking to purchase instead? <Link href="/find-my-home/buy" className="font-semibold text-brand-700 underline underline-offset-4">Go to Buy a home or land</Link>.
          </p>
        </header>
        <RentHomeJourney
          initialCriteria={initialCriteria}
          isAuthenticated={Boolean(user)}
          userId={user?.id}
          userEmail={user?.email}
          userPhone={user?.phone_confirmed_at ? user.phone : undefined}
          userName={user?.user_metadata?.full_name}
        />
      </main>
      <Footer />
    </div>
  );
}
