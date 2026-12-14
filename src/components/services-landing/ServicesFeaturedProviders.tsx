import Image from "next/image";
import Link from "next/link";
import { BadgeCheck, ChevronRight, Star } from "lucide-react";
import { Container } from "@/components/ui/Container";
import { Section, SectionHeader } from "@/components/ui/Section";
import { FEATURED_PROVIDERS_LIMIT } from "@/lib/constants";
import { createClient } from "@/lib/supabase/server";

type FeaturedProvider = {
  id: string;
  business_name: string;
  profile_photo_url: string | null;
  average_rating: number | null;
  total_reviews: number | null;
  primary_location: string | null;
};

async function getFeaturedProviders(): Promise<FeaturedProvider[] | null> {
  try {
    const supabase = await createClient();
    const { data, error } = await supabase
      .from("service_providers")
      .select(
        "id,business_name,profile_photo_url,average_rating,total_reviews,primary_location",
      )
      .eq("is_verified", true)
      .eq("is_active", true)
      .eq("account_status", "active")
      .not("average_rating", "is", null)
      .gt("total_reviews", 0)
      .order("average_rating", { ascending: false })
      .order("total_reviews", { ascending: false })
      .order("id", { ascending: true })
      .limit(FEATURED_PROVIDERS_LIMIT);

    return error ? null : data;
  } catch {
    return null;
  }
}

function ProviderRow({ provider }: { provider: FeaturedProvider }) {
  const rating = provider.average_rating;
  const reviewCount = provider.total_reviews;

  return (
    <li className="min-w-0 border-b border-[var(--line)]">
      <Link
        href={`/services/provider/${provider.id}`}
        className="group flex min-h-[86px] items-center gap-3 rounded-md px-1 py-3"
      >
        <span
          className="relative grid size-14 shrink-0 place-items-center overflow-hidden rounded-lg bg-[var(--brand-selection)] text-lg font-semibold text-[var(--brand-link)]"
          aria-hidden="true"
        >
          {provider.profile_photo_url ? (
            <Image
              src={provider.profile_photo_url}
              alt=""
              fill
              sizes="56px"
              className="object-cover"
            />
          ) : (
            provider.business_name.slice(0, 1)
          )}
        </span>
        <span className="grid min-w-0 flex-1 gap-1">
          <strong className="break-words text-[var(--ink)] group-hover:underline">
            {provider.business_name}
          </strong>
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--muted)]">
            <span className="inline-flex items-center gap-1">
              <BadgeCheck
                size={15}
                className="text-[var(--brand-link)]"
                aria-hidden="true"
              />
              Verified
            </span>
            {rating !== null && reviewCount !== null && (
              <span className="inline-flex items-center gap-1">
                <Star size={14} aria-hidden="true" />
                <span aria-hidden="true">
                  {rating.toFixed(1)} ({reviewCount})
                </span>
                <span className="sr-only">
                  Rated {rating.toFixed(1)} out of 5 from {reviewCount} reviews
                </span>
              </span>
            )}
          </span>
          {provider.primary_location && (
            <span className="text-xs text-[var(--muted)]">
              {provider.primary_location}
            </span>
          )}
        </span>
        <ChevronRight
          size={18}
          className="shrink-0 text-[var(--brand-link)]"
          aria-hidden="true"
        />
      </Link>
    </li>
  );
}

export async function ServicesFeaturedProviders() {
  const providers = await getFeaturedProviders();

  return (
    <Section background="white" padding="sm" id="featured-providers">
      <Container>
        <SectionHeader title="Top-rated providers" align="left" />
        {providers && providers.length > 0 ? (
          <ul
            className="mt-4 grid border-t border-[var(--line)] md:grid-cols-2 md:gap-x-8"
            role="list"
          >
            {providers.map((provider) => (
              <ProviderRow key={provider.id} provider={provider} />
            ))}
          </ul>
        ) : (
          <p className="mt-3 max-w-lg text-sm leading-relaxed text-[var(--muted)]">
            {providers === null
              ? "Featured providers are unavailable right now. You can still search the directory."
              : "There are no featured providers to show yet. Browse the directory to find providers."}
          </p>
        )}
        <Link
          href="/services/browse"
          className="mt-4 inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-[var(--brand-link)] hover:underline"
        >
          Browse providers <ChevronRight size={17} aria-hidden="true" />
        </Link>
      </Container>
    </Section>
  );
}
