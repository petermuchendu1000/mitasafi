import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft, CalendarDays } from "lucide-react";
import { homeFont } from "@/components/landing/home-font";
import { getCachedRoles, getCachedUser } from "@/lib/cache/queries";
import { hasRole } from "@/lib/identity/roles";
import {
  landlordRentPaymentPlansPath,
  rentPaymentPlans,
  rentPlanId,
  rentPlanStatusLabels,
  type RentPaymentPlan,
} from "@/lib/landlord/rent-payment-plans";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  formatRentAmount,
  formatRentDate,
  formatRentMonth,
} from "../../../rent/rent-display";
import { PlanForm, WithdrawProposal } from "./PlanForm";
import styles from "./payment-plans.module.css";

export const metadata: Metadata = {
  title: "Rent payment plans | MitaSafi",
  robots: { index: false },
};
export const dynamic = "force-dynamic";

async function loadPlans(actor: string, bill?: string) {
  try {
    const { data, error } = await createAdminClient()
      .rpc("get_rent_payment_plans", {
        p_actor_id: actor,
        p_side: "landlord",
        ...(bill && { p_bill_id: bill }),
      })
      .abortSignal(AbortSignal.timeout(10_000));
    const parsed = rentPaymentPlans.safeParse(data);
    return !error && parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function PlanCard({ plan, today }: { plan: RentPaymentPlan; today: string }) {
  const { installments } = plan;
  const covered = installments.filter(
    ({ remaining }) => remaining === 0,
  ).length;
  const next = installments.find(({ remaining }) => remaining > 0);
  const running = plan.status === "accepted";
  return (
    <li className={styles.plan}>
      <div className={styles.planHeading}>
        <div>
          <h3>{formatRentMonth(plan.period)} rent</h3>
          {plan.unit_label && (
            <p className={styles.muted}>Unit {plan.unit_label}</p>
          )}
        </div>
        <p className={styles.status} data-status={plan.status}>
          {rentPlanStatusLabels[plan.status]}
        </p>
      </div>
      {(running || plan.status === "complete") && (
        <div className={styles.progressBlock}>
          <p>
            {covered} of {installments.length} installments covered
          </p>
          <progress
            value={covered}
            max={installments.length}
            aria-label="Installments covered"
          />
          {running && next && (
            <p className={styles.muted}>
              <strong>{formatRentAmount(next.remaining)}</strong> ·{" "}
              {next.due_on < today ? "Past due since" : "Due"}{" "}
              <time dateTime={next.due_on}>{formatRentDate(next.due_on)}</time>
            </p>
          )}
        </div>
      )}
      {plan.status === "proposed" && (
        <p className={styles.muted}>
          Sent{" "}
          <time dateTime={plan.created_at}>
            {formatRentDate(plan.created_at)}
          </time>{" "}
          · {formatRentAmount(plan.balance)} bill balance
        </p>
      )}
      <details className={styles.details}>
        <summary>Installment schedule</summary>
        <ol>
          {installments.map(({ due_on, amount, remaining }) => (
            <li key={due_on}>
              <time dateTime={due_on}>{formatRentDate(due_on)}</time>
              <strong>{formatRentAmount(amount)}</strong>
              {running && remaining > 0 && remaining < amount && (
                <span className={styles.muted}>
                  {formatRentAmount(remaining)} left
                </span>
              )}
              {(running || plan.status === "complete") && remaining === 0 && (
                <span className={styles.muted}>Covered</span>
              )}
            </li>
          ))}
        </ol>
      </details>
      {plan.status === "proposed" && <WithdrawProposal id={plan.id} />}
    </li>
  );
}

export default async function LandlordPaymentPlans({
  searchParams,
}: {
  searchParams?: Promise<{ bill?: string | string[] }>;
} = {}) {
  const [{ user, error: authError }, { roles, error: rolesError }, query] =
    await Promise.all([getCachedUser(), getCachedRoles(), searchParams]);
  if (authError || !user)
    redirect(
      `/login?redirectTo=${encodeURIComponent(landlordRentPaymentPlansPath)}`,
    );
  if (rolesError || !hasRole(roles, "landlord")) redirect("/dashboard");
  const bill = rentPlanId.safeParse(query?.bill);
  const selectedBill = bill.success ? bill.data.toLowerCase() : undefined;
  const selectedPath = selectedBill
    ? `${landlordRentPaymentPlansPath}?bill=${selectedBill}`
    : landlordRentPaymentPlansPath;
  const data = await loadPlans(user.id, selectedBill);
  const eligible = data?.eligible_bills.filter(
    ({ id }) => !selectedBill || id === selectedBill,
  );
  const listed = data?.plans.filter(
    ({ bill_id }) => !selectedBill || bill_id === selectedBill,
  );
  const live = listed?.filter(
    ({ status }) => status === "proposed" || status === "accepted",
  );
  const previous = listed?.filter(
    ({ status }) => status !== "proposed" && status !== "accepted",
  );
  return (
    <article className={`${homeFont.variable} ${styles.page}`}>
      <header className={styles.heading}>
        <Link href="/dashboard/landlord/rent" className={styles.link}>
          <ArrowLeft aria-hidden="true" size={16} /> Rent overview
        </Link>
        <h1>Rent payment plans</h1>
        {selectedBill && (
          <Link href={landlordRentPaymentPlansPath} className={styles.link}>
            View all payment plans
          </Link>
        )}
      </header>
      {!data ? (
        <section className={styles.panel} aria-labelledby="plans-unavailable">
          <h2 id="plans-unavailable">Couldn’t load payment plans</h2>
          <a href={selectedPath} className={styles.link}>
            Try again
          </a>
        </section>
      ) : (
        <>
          <section className={styles.panel} aria-labelledby="plan-new">
            <h2 id="plan-new">Propose a payment plan</h2>
            {eligible?.length ? (
              <>
                <p className={styles.muted}>
                  Split one rent bill into two to six installments. The tenant
                  accepts in My home and approves each M-Pesa payment.
                </p>
                <PlanForm
                  key={selectedBill ?? "all"}
                  bills={eligible}
                  today={data.today}
                  initialBillId={selectedBill}
                />
              </>
            ) : (
              <p className={styles.muted}>
                {selectedBill
                  ? "This bill is unavailable for a new plan."
                  : "No eligible rent bills. You can propose a plan for an unpaid KES bill with a linked tenant."}
              </p>
            )}
          </section>
          <section className={styles.panel} aria-labelledby="plan-live">
            <h2 id="plan-live">Open plans</h2>
            {live?.length ? (
              <ul className={styles.list}>
                {live.map((plan) => (
                  <PlanCard key={plan.id} plan={plan} today={data.today} />
                ))}
              </ul>
            ) : (
              <p className={styles.empty}>
                <CalendarDays size={18} aria-hidden="true" /> No open payment
                plans.
              </p>
            )}
          </section>
          {!!previous?.length && (
            <section className={styles.panel} aria-labelledby="plan-history">
              <h2 id="plan-history">Plan history</h2>
              <ul className={styles.list}>
                {previous.map((plan) => (
                  <PlanCard key={plan.id} plan={plan} today={data.today} />
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </article>
  );
}
