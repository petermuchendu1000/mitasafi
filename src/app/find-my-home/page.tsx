import type { Metadata } from "next";
import { Footer } from "@/components/landing";
import { HomeNavbar } from "@/components/landing/HomeNavbar";
import { homeFont } from "@/components/landing/home-font";
import homeStyles from "@/components/landing/HomePage.module.css";
import { FindMyHomeJourney } from "@/components/find-my-home/FindMyHomeJourney";
import { parseHomeJourneySearchParams } from "@/lib/find-my-home/criteria";
import { createClient } from "@/lib/supabase/server";
import { siteUrl } from "@/lib/site/urls";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const title = "Find My Home | Rent or Buy with MitaSafi";
const description =
  "Tell MitaSafi whether you want to rent or buy, choose a location and budget, see matching homes, save alerts, or ask our team for help.";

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

async function currentUser() {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    return user;
  } catch {
    // Discovery and the question flow remain usable when account services are
    // unavailable. Alert and lead requests still perform their own checks.
    return null;
  }
}

export default async function FindMyHomePage({ searchParams }: PageProps) {
  const [params, user] = await Promise.all([searchParams, currentUser()]);
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (typeof value === "string" && value) query.set(key, value);
  }
  const parsed = parseHomeJourneySearchParams(query);
  const initialCriteria = parsed.success ? parsed.data : undefined;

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
            A home search built around your next move
          </h1>
          <p className="mt-3 max-w-2xl text-base leading-relaxed text-gray-600">
            Rent or buy, compare real MitaSafi listings, and choose whether you
            want alerts or a private follow-up from our team.
          </p>
        </header>
        <FindMyHomeJourney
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
