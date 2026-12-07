import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { z } from "zod";
import { nairobiToday } from "@/lib/landlord/rent-status";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { RentCollection } from "./RentCollection";
import { RentBillingSetup } from "./RentBillingSetup";
import { loadRentOverview } from "./rent-overview-data";

export const metadata: Metadata = { title: "Rent overview | MitaSafi" };

const pageHref = "/dashboard/landlord/rent";
const batch = z.object({ remaining: z.boolean() });

export default async function LandlordRentPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(`/login?redirectTo=${encodeURIComponent(pageHref)}`);

  const result = await (async () => {
    // The database schedule issues the main batch. This scoped pass covers
    // bills that came due after its last run while the landlord is here.
    const issuance = await createAdminClient().rpc("issue_my_rent_bills", {
      p_actor_id: user.id,
      p_limit: 100,
    });
    const parsed = batch.safeParse(issuance.data);
    if (issuance.error || !parsed.success) return null;
    if (parsed.data.remaining) return { status: "preparing" as const };
    return {
      status: "ready" as const,
      report: await loadRentOverview(supabase, user.id, nairobiToday()),
    };
  })().catch(() => null);
  if (!result || result.status === "preparing") {
    const preparing = result?.status === "preparing";
    return (
      <div className="mx-auto max-w-6xl space-y-4">
        <h1 className="text-3xl font-bold text-gray-900">Rent overview</h1>
        <section className="space-y-3 rounded-xl border border-gray-200 bg-white p-5 sm:p-6">
          <h2 className="text-base font-semibold text-gray-900">
            {preparing ? "Preparing rent bills" : "Rent totals unavailable"}
          </h2>
          <p className="text-sm leading-6 text-gray-600">
            {preparing
              ? "We’re creating the remaining bills. Check again shortly for the full overview."
              : "We couldn’t load all the rent records. Try again to see the full overview."}
          </p>
          <a
            className="inline-flex min-h-11 items-center rounded-lg border border-gray-300 px-4 text-sm font-semibold text-brand-700 hover:border-brand-700"
            href={pageHref}
          >
            {preparing ? "Check again" : "Try again"}
          </a>
        </section>
      </div>
    );
  }

  const { report } = result;
  return (
    <RentCollection
      report={report}
      billingSetup={
        <RentBillingSetup
          asOf={report.asOf}
          startsOn={report.billingStartsOn}
        />
      }
    />
  );
}
