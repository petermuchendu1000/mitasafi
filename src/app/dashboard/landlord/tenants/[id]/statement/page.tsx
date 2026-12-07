import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft, FileText } from "lucide-react";
import { formatCivil, nairobiToday } from "@/lib/landlord/rent-status";
import { createClient } from "@/lib/supabase/server";
import { loadLeaseStatements } from "./statement-data";
import { StatementView } from "./StatementView";

export const metadata: Metadata = { title: "Rent statement | MitaSafi" };

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const tenantDirectory = "/dashboard/landlord/tenants";

function StatementUnavailable({
  backHref,
  retryHref,
  noLease = false,
}: {
  backHref: string;
  retryHref?: string;
  noLease?: boolean;
}) {
  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <Link
        href={backHref}
        className="inline-flex min-h-11 items-center gap-2 text-sm font-medium text-gray-700 hover:text-gray-950"
      >
        <ArrowLeft aria-hidden="true" size={16} />
        {backHref === tenantDirectory ? "Tenants" : "Tenant profile"}
      </Link>
      <section className="space-y-3 rounded-2xl border border-gray-200 bg-white p-5 sm:p-7">
        <FileText aria-hidden="true" className="size-6 text-gray-600" />
        <h1 className="text-xl font-semibold text-gray-950">
          {noLease ? "No rent statement yet" : "Rent statement unavailable"}
        </h1>
        <p className="max-w-lg text-sm leading-6 text-gray-700">
          {noLease
            ? "Rent statements appear once this tenant has a lease."
            : "We couldn’t load the full statement. Try again to see up-to-date figures."}
        </p>
        {retryHref && (
          <a
            href={retryHref}
            className="inline-flex min-h-11 items-center rounded-lg border border-gray-300 px-4 text-sm font-semibold text-gray-950 hover:border-gray-500"
          >
            Try again
          </a>
        )}
      </section>
    </div>
  );
}

export default async function TenantStatementPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ lease?: string | string[] }>;
}) {
  const { id } = await params;
  if (!uuid.test(id)) notFound();

  const tenantHref = `${tenantDirectory}/${id}`;
  const requestedLease = (await searchParams)?.lease;
  const validLease =
    typeof requestedLease === "string" && uuid.test(requestedLease)
      ? requestedLease.toLowerCase()
      : undefined;
  const statementHref = `${tenantHref}/statement${validLease ? `?lease=${validLease}` : ""}`;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(`/login?redirectTo=${encodeURIComponent(statementHref)}`);

  const tenantResult = await Promise.resolve(
    supabase
      .from("tenants")
      .select("id, full_name")
      .eq("id", id)
      .eq("created_by", user.id)
      .maybeSingle(),
  ).catch(() => null);
  if (!tenantResult || tenantResult.error)
    return (
      <StatementUnavailable
        backHref={tenantDirectory}
        retryHref={statementHref}
      />
    );
  const tenant = tenantResult.data;
  if (!tenant) notFound();

  const today = nairobiToday();
  const statements = await loadLeaseStatements(
    supabase,
    tenant.id,
    user.id,
    today,
  ).catch(() => null);
  if (!statements)
    return (
      <StatementUnavailable backHref={tenantHref} retryHref={statementHref} />
    );
  if (statements.length === 0)
    return <StatementUnavailable backHref={tenantHref} noLease />;

  const initialLeaseId = statements.find(({ lease }) => lease.id === validLease)
    ?.lease.id;
  return (
    <StatementView
      key={initialLeaseId ?? "default"}
      initialLeaseId={initialLeaseId}
      tenantHref={tenantHref}
      tenantName={tenant.full_name}
      generatedOn={formatCivil(today)}
      statements={statements}
    />
  );
}
