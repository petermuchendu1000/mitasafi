import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowRight, Home, Search } from "lucide-react";
import { Footer } from "@/components/landing";
import { HomeNavbar } from "@/components/landing/HomeNavbar";
import { homeFont } from "@/components/landing/home-font";
import homeStyles from "@/components/landing/HomePage.module.css";
import {
  homeJourneyQuery,
  legacyHomeJourneyRedirect,
} from "@/lib/find-my-home/routes";
import { siteUrl } from "@/lib/site/urls";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const title = "Find My Home | Rent or Buy with MitaSafi";
const description =
  "Choose a dedicated rental journey or a dedicated home and land buying journey with MitaSafi.";

export const metadata: Metadata = {
  title,
  description,
  keywords: null,
  alternates: { canonical: siteUrl("/find-my-home") },
  openGraph: {
    title,
    description,
    type: "website",
    url: siteUrl("/find-my-home"),
  },
};

interface PageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

const primaryLink =
  "action-primary inline-flex min-h-12 items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold";
const secondaryLink =
  "inline-flex min-h-12 items-center justify-center rounded-lg border border-gray-300 px-4 py-2.5 text-sm font-semibold text-gray-700 hover:bg-gray-50";

export default async function FindMyHomePage({ searchParams }: PageProps) {
  const params = await searchParams;
  const destination = legacyHomeJourneyRedirect(homeJourneyQuery(params));
  if (destination) redirect(destination);

  return (
    <div className={`${homeFont.variable} ${homeStyles.home} bg-gray-50`}>
      <a href="#find-my-home" className={homeStyles.skipLink}>
        Skip to Find My Home
      </a>
      <HomeNavbar activePage="find-my-home" />
      <main id="find-my-home" tabIndex={-1} className="px-4 py-10 sm:px-6 sm:py-14">
        <header className="mx-auto mb-8 max-w-3xl">
          <p className="mb-2 text-sm font-bold uppercase tracking-wide text-brand-700">
            Find My Home
          </p>
          <h1 className="text-3xl font-bold tracking-tight text-gray-950 sm:text-4xl">
            Should you rent or buy?
          </h1>
          <p className="mt-3 max-w-2xl text-base leading-relaxed text-gray-600">
            Choose one journey. Renting and buying have different property
            options, budgets, questions and next steps.
          </p>
        </header>

        <div className="mx-auto grid w-full max-w-4xl gap-5 md:grid-cols-2">
          <article className="flex flex-col rounded-2xl border border-gray-200 bg-white p-6 shadow-sm">
            <Search className="mb-4 size-8 text-brand-700" aria-hidden="true" />
            <h2 className="text-2xl font-bold text-gray-950">Find a rental</h2>
            <p className="mt-3 flex-1 leading-relaxed text-gray-600">
              Set a monthly rent budget, choose bedrooms and a move-in timeline,
              then see rentals or save a rental alert.
            </p>
            <div className="mt-6 grid gap-3">
              <Link href="/find-my-home/rent" className={primaryLink}>
                Start the rental journey <ArrowRight className="size-4" aria-hidden="true" />
              </Link>
              <Link href="/properties" className={secondaryLink}>
                Browse rentals now
              </Link>
            </div>
          </article>

          <article className="flex flex-col rounded-2xl border border-gray-200 bg-white p-6 shadow-sm">
            <Home className="mb-4 size-8 text-brand-700" aria-hidden="true" />
            <h2 className="text-2xl font-bold text-gray-950">Buy a home or land</h2>
            <p className="mt-3 flex-1 leading-relaxed text-gray-600">
              Set a purchase budget, choose a home or residential plot, then see
              sale listings or ask our team about the buying process.
            </p>
            <div className="mt-6 grid gap-3">
              <Link href="/find-my-home/buy" className={primaryLink}>
                Start the buying journey <ArrowRight className="size-4" aria-hidden="true" />
              </Link>
              <Link href="/properties?intent=sale" className={secondaryLink}>
                Browse properties for sale
              </Link>
            </div>
          </article>
        </div>
      </main>
      <Footer />
    </div>
  );
}
