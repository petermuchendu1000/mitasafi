import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { z } from "zod";
import { homeFont } from "@/components/landing/home-font";
import { getCachedRoles, getCachedUser } from "@/lib/cache/queries";
import { hasRole } from "@/lib/identity/roles";
import {
  landlordUtilitiesPath,
  utilityCategoryLabel,
  utilityInvoiceCategory,
  utilityInvoiceId,
  utilityPageSize,
  utilityPaymentMax,
} from "@/lib/landlord/utility-invoices";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  formatRentAmount,
  formatRentMonth,
} from "../../../../rent/rent-display";
import controls from "../../../../rent/utilities/utilities.module.css";
import { AddSchedule, StopSchedule } from "./ScheduleForms";
import styles from "./schedules.module.css";

export const metadata: Metadata = {
  title: "Monthly utility billing | MitaSafi",
  robots: { index: false },
};
export const dynamic = "force-dynamic";

const scope = z.object({
  id: utilityInvoiceId,
  unit_label: z.string().max(200),
});
const report = z.object({
  count: z.number().int().nonnegative(),
  eligible_leases: z.array(scope).max(200),
  schedules: z
    .array(
      scope.omit({ id: true }).extend({
        id: utilityInvoiceId,
        lease_id: utilityInvoiceId,
        category: utilityInvoiceCategory,
        amount: z.number().min(1).max(utilityPaymentMax),
        due_day: z.number().int().min(1).max(28),
        starts_on: z.string().date(),
        enabled: z.boolean(),
        current_occupancy: z.boolean(),
      }),
    )
    .max(utilityPageSize),
});
const maxPage = Math.floor(1_000_000 / utilityPageSize) + 1;

async function loadSchedules(actor: string, page: number, lease?: string) {
  try {
    const result = await createAdminClient()
      .rpc("get_utility_fixed_schedules", {
        p_actor_id: actor,
        p_offset: (page - 1) * utilityPageSize,
        ...(lease && { p_lease_id: lease }),
      })
      .abortSignal(AbortSignal.timeout(8_000));
    const parsed = report.safeParse(result.data);
    return !result.error && parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export default async function UtilitySchedules({
  searchParams,
}: {
  searchParams?: Promise<{
    lease?: string | string[];
    page?: string | string[];
  }>;
} = {}) {
  const [session, roles, query] = await Promise.all([
    getCachedUser(),
    getCachedRoles(),
    searchParams,
  ]);
  const parsed = utilityInvoiceId.safeParse(query?.lease);
  const lease = parsed.success ? parsed.data : undefined;
  const requestedPage =
    typeof query?.page === "string" && /^[1-9]\d{0,4}$/.test(query.page)
      ? Number(query.page)
      : 1;
  const activePage = requestedPage <= maxPage ? requestedPage : 1;
  const base = `${landlordUtilitiesPath}/schedules`;
  const pageLink = (page: number) => {
    const params = new URLSearchParams({
      ...(lease && { lease }),
      ...(page > 1 && { page: String(page) }),
    });
    return params.size ? `${base}?${params}` : base;
  };
  const invoicePath = lease
    ? `${landlordUtilitiesPath}?${new URLSearchParams({ lease })}`
    : landlordUtilitiesPath;
  if (session.error || !session.user)
    redirect(`/login?redirectTo=${encodeURIComponent(pageLink(activePage))}`);
  if (roles.error || !hasRole(roles.roles, "landlord")) redirect("/dashboard");
  const data = await loadSchedules(session.user.id, activePage, lease);
  const more = Boolean(
    data && activePage < maxPage && data.count > activePage * utilityPageSize,
  );
  return (
    <article className={`${homeFont.variable} ${controls.page}`}>
      <header className={controls.heading}>
        <Link href={invoicePath} className={controls.link}>
          <ArrowLeft size={16} aria-hidden="true" /> Utility invoices
        </Link>
        <h1>Monthly utility billing</h1>
        <p className={controls.muted}>
          Repeat a fixed utility charge from next month.
        </p>
      </header>
      {!data ? (
        <section className={controls.card} aria-label="Schedules unavailable">
          <p>Couldn’t load monthly schedules.</p>
          <a href={pageLink(activePage)} className={controls.link}>
            Try again
          </a>
        </section>
      ) : (
        <>
          <section
            className={controls.card}
            aria-labelledby="utility-schedule-new"
          >
            <h2 id="utility-schedule-new" className={styles.title}>
              Set a fixed monthly charge
            </h2>
            {data.eligible_leases.length ? (
              <AddSchedule leases={data.eligible_leases} activeLease={lease} />
            ) : (
              <p className={controls.muted}>
                Monthly billing needs an active KES lease linked to a tenant.
              </p>
            )}
          </section>
          <section aria-labelledby="utility-schedules">
            <h2 id="utility-schedules" className={styles.title}>
              Schedules
            </h2>
            {data.schedules.length ? (
              <ul className={controls.list}>
                {data.schedules.map((item) => {
                  const label = `${utilityCategoryLabel[item.category]} · ${item.unit_label}`;
                  return (
                    <li className={controls.card} key={item.id}>
                      <div className={controls.cardHeader}>
                        <div>
                          <h3 className={styles.title}>{label}</h3>
                          <p className={controls.muted}>
                            {item.enabled
                              ? item.current_occupancy
                                ? `From ${formatRentMonth(item.starts_on.slice(0, 7))}`
                                : "Lease no longer eligible"
                              : "Stopped"}
                          </p>
                        </div>
                        <div className={controls.figure}>
                          <strong>{formatRentAmount(item.amount)}</strong>
                          <p className={controls.muted}>
                            Due day {item.due_day}
                          </p>
                        </div>
                      </div>
                      {item.enabled && (
                        <StopSchedule id={item.id} label={label} />
                      )}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className={controls.muted}>
                {activePage === 1
                  ? "No monthly schedules yet."
                  : "No schedules on this page."}
              </p>
            )}
            {(activePage > 1 || more) && (
              <nav
                className={controls.pagination}
                aria-label="Monthly billing pages"
              >
                {activePage > 1 && (
                  <Link
                    className={controls.link}
                    href={pageLink(activePage - 1)}
                  >
                    <ArrowLeft size={16} aria-hidden="true" /> Previous
                  </Link>
                )}
                <span>Page {activePage}</span>
                {more && (
                  <Link
                    className={controls.link}
                    href={pageLink(activePage + 1)}
                  >
                    Next <ArrowRight size={16} aria-hidden="true" />
                  </Link>
                )}
              </nav>
            )}
          </section>
        </>
      )}
    </article>
  );
}
