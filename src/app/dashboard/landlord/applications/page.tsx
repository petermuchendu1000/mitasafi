/**
 * Tenant applications for this landlord's listings.
 *
 * WHAT THIS REPLACES
 *   Nothing. "Applications" was in the sidebar and the route did not exist, so
 *   the link 404'd — while PricingSection sold "Receive applications" on both
 *   paid plans. There was no table behind it either; 20260355000000 adds one.
 *
 * IF THE MIGRATION IS NOT APPLIED YET
 *   This page is deliberately tolerant of the table being absent. The
 *   migration ships in the same change but is applied to production
 *   separately, and a 500 in the interval would be a worse answer than saying
 *   plainly that the feature is not switched on. PostgREST reports a missing
 *   relation as 42P01 or PGRST205.
 *
 * AUTHORIZATION
 *   rental_applications carries landlord_id, set by trigger from the listing,
 *   so that is the filter — and RLS enforces the same thing independently.
 */

import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { buildApplicationQueue } from "@/lib/landlord/applications";
import { ApplicationsQueue } from "./ApplicationsQueue";
import { ApplicationsNotEnabled } from "./ApplicationsNotEnabled";

/** PostgREST returns numeric as a string; null must not quietly become 0. */
function num(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

const MISSING_TABLE = new Set(["42P01", "PGRST205", "PGRST106"]);

function batches(ids: string[]) {
  const parts: string[][] = [];
  for (let start = 0; start < ids.length; start += 100) {
    parts.push(ids.slice(start, start + 100));
  }
  return parts;
}

function ApplicationsUnavailable() {
  return (
    <section className="space-y-4">
      <h1 className="text-2xl font-bold text-gray-900">Applications</h1>
      <div className="rounded-xl border border-gray-200 bg-white p-5">
        <p role="alert" className="text-sm text-gray-700">
          We couldn’t load your applications.
        </p>
        <Link href="/dashboard/landlord/applications" prefetch={false} className="inline-flex min-h-11 items-center text-sm font-medium text-brand-700 hover:underline">
          Try again
        </Link>
      </div>
    </section>
  );
}

export default async function ApplicationsPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login?redirectTo=/dashboard/landlord/applications");
  const landlordId = user.id;

  const { data: rows, error } = await supabase
    .from("rental_applications")
    // prettier-ignore
    .select(
      "id, listing_id, applicant_id, full_name, email, phone, occupation, employer, monthly_income, household_size, move_in_date, lease_months, message, status, decided_at, created_at",
    )
    .eq("landlord_id", landlordId)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(2000);

  if (error) {
    if (MISSING_TABLE.has(error.code ?? "")) {
      return <ApplicationsNotEnabled />;
    }
    console.error("[Applications] query failed:", error.code);
    return <ApplicationsUnavailable />;
  }

  const applications = rows ?? [];

  const listingIds = Array.from(new Set(applications.map((a) => a.listing_id)));
  const [listingResults, noteResults] = await Promise.all([
    Promise.all(batches(listingIds).map((ids) =>
      supabase
        .from("listings")
        .select("id, title, rent_amount")
        .eq("landlord_id", landlordId)
        .in("id", ids),
    )),
    Promise.all(batches(applications.map(({ id }) => id)).map((ids) =>
      supabase
        .from("rental_application_owner_notes")
        .select("application_id, landlord_notes")
        .in("application_id", ids),
    )),
  ]);
  const noteError = noteResults.find((result) => result.error)?.error;
  if (noteError) {
    // An unavailable note must never appear as an empty draft that can overwrite it.
    console.error("[Applications] private notes unavailable:", noteError.code);
    return <ApplicationsUnavailable />;
  }
  const notesById = new Map(
    noteResults.flatMap(({ data }) => data ?? [])
      .map(({ application_id, landlord_notes }) => [application_id, landlord_notes]),
  );

  const { applications: queue, stats } = buildApplicationQueue({
    applications: applications.map((a) => ({
      ...a,
      landlord_notes: notesById.get(a.id) ?? null,
      monthly_income: num(a.monthly_income),
      household_size: a.household_size,
      lease_months: a.lease_months,
    })),
    listings: listingResults.flatMap(({ data }) => data ?? []).map((l) => ({
      id: l.id,
      title: l.title,
      rent_amount: num(l.rent_amount),
    })),
  });

  return <ApplicationsQueue applications={queue} stats={stats} />;
}
