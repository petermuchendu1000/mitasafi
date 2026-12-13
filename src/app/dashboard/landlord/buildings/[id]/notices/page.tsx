import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { notFound, redirect } from "next/navigation";
import { getCachedRoles, getCachedUser } from "@/lib/cache/queries";
import { hasRole } from "@/lib/identity/roles";
import { sanitizeUUID } from "@/lib/security/sanitize";
import { createClient } from "@/lib/supabase/server";
import { readOwnerBuildingNotices } from "@/lib/tenant/building-notices";
import { OwnerBuildingNotices } from "./OwnerBuildingNotices";
import { ownerBuildingNoticesPath, ownerBuildingPath } from "./view";

export const metadata: Metadata = {
  title: "Building notices | MitaSafi",
  robots: { index: false, follow: false },
};

const linkClass =
  "inline-flex min-h-11 items-center gap-2 rounded-md text-sm font-semibold text-brand-700 underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700";

export default async function BuildingNoticesPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ before?: string | string[] }>;
}) {
  const [route, query] = await Promise.all([params, searchParams]);
  const id = sanitizeUUID(route.id);
  if (!id) notFound();
  const before =
    typeof query?.before === "string" ? sanitizeUUID(query.before) : null;
  const path = ownerBuildingNoticesPath(id, before);

  const [{ user, error: authError }, { roles, error: rolesError }] =
    await Promise.all([getCachedUser(), getCachedRoles()]);
  if (authError || !user)
    redirect(`/login?redirectTo=${encodeURIComponent(path)}`);
  if (rolesError || !hasRole(roles, "landlord")) redirect("/dashboard");

  const supabase = await createClient();
  const { data: building, error: buildingError } = await supabase
    .from("buildings")
    .select("id,name")
    .eq("id", id)
    .eq("landlord_id", user.id)
    .maybeSingle();

  if (!buildingError && !building) notFound();
  const result = building
    ? await readOwnerBuildingNotices(user.id, building.id, before)
    : null;
  if (result?.outcome === "not_available") notFound();

  return (
    <section
      className="mx-auto max-w-5xl space-y-5"
      aria-labelledby="building-notices-heading"
    >
      <header>
        <Link href={ownerBuildingPath(id)} className={linkClass}>
          <ArrowLeft size={16} aria-hidden="true" /> Back to building
        </Link>
        <h1
          id="building-notices-heading"
          className="mt-2 text-2xl font-bold text-gray-950"
        >
          Building notices
        </h1>
        {building && (
          <>
            <p className="mt-1 font-medium text-gray-800 [overflow-wrap:anywhere]">
              {building.name}
            </p>
            <p className="mt-1 text-sm leading-relaxed text-gray-600">
              Linked residents with a current lease in this building can see
              each notice in My Home for 30 days.
            </p>
          </>
        )}
      </header>

      {result?.outcome === "ok" && building ? (
        <OwnerBuildingNotices
          key={building.id}
          buildingId={building.id}
          notices={result.notices}
          observedAt={new Date().getTime()}
          showBackToLatest={before !== null}
          nextNoticeId={result.nextNoticeId}
        />
      ) : (
        <div
          role="alert"
          className="rounded-xl border border-gray-200 bg-white p-4 text-sm text-gray-800"
        >
          <p>We couldn’t load building notices.</p>
          <a href={path} className={linkClass}>
            Try again
          </a>
        </div>
      )}
    </section>
  );
}
