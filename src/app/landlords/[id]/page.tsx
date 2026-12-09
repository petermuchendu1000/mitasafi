/**
 * One landlord's homes.
 *
 * Reached only from the "See N other homes" link on a listing's contact card.
 * It exists because that link had nowhere to go: no route listed a single
 * landlord's properties.
 *
 * Deliberately noindex. The page says which homes one person owns, keyed by
 * their account id, and the name on it is already masked to a first name and a
 * last initial for the same reason. That is fine for a tenant who arrived from
 * one of those listings and is reasonably asking "what else do they have"; it
 * is not something to publish to search engines, where it becomes a standing
 * directory of who owns what.
 *
 * The landlord comes from public.profiles_public, which admits the owner of
 * any active listing. A landlord with no active listing therefore has no row
 * and this page 404s, which is the right answer: there would be nothing to
 * show anyway.
 */

import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { Shield } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { searchListings } from "@/lib/listings/search";
import { Navbar, Footer } from "@/components/landing";
import { Container } from "@/components/ui";
import { PropertyCard } from "@/components/listings/PropertyCard";

export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

function maskName(fullName: string | null): string {
  const parts = (fullName ?? "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "Property owner";
  if (parts.length === 1) return parts[0];
  return `${parts[0]} ${parts[parts.length - 1].charAt(0).toUpperCase()}.`;
}

export default async function LandlordListingsPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;

  const supabase = await createClient();
  const { data: landlord } = await supabase
    .from("profiles_public")
    .select("id, full_name, is_verified")
    .eq("id", id)
    .maybeSingle();

  if (!landlord?.id) notFound();

  const { listings } = await searchListings(
    { landlordId: id, limit: 24, sortBy: "newest" },
    supabase,
  );

  if (listings.length === 0) notFound();

  const name = maskName(landlord.full_name);

  return (
    <>
      <Navbar />
      {/*
        pt-20 clears the Navbar, which is `fixed top-0` at h-16 on a phone and
        h-20 from lg up (Navbar.tsx:83,88). Without it the bar sits on top of
        the heading. Same value /saved uses.
      */}
      <main className="pb-10 pt-20">
        <Container>
          <header className="mb-5">
            <p className="text-[0.7rem] font-semibold uppercase tracking-[0.12em] text-gray-500">
              Homes from
            </p>
            <h1 className="mt-1 text-xl font-semibold text-gray-900 sm:text-2xl">
              {name}
            </h1>
            <p className="mt-1 text-sm text-gray-600">
              {listings.length} {listings.length === 1 ? "home" : "homes"}{" "}
              available now
            </p>
            {landlord.is_verified && (
              <p className="mt-2 flex items-center gap-1 text-xs font-medium text-brand-700">
                <Shield className="h-3 w-3" aria-hidden="true" />
                Verified landlord
              </p>
            )}
          </header>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {listings.map((listing, index) => (
              <PropertyCard
                key={listing.id}
                listing={listing}
                priority={index < 3}
              />
            ))}
          </div>
        </Container>
      </main>
      <Footer />
    </>
  );
}
