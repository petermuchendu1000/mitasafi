import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { CustomerDashboardShell } from "@/components/dashboard/services";
import { homeFont } from "@/components/landing/home-font";
import {
  rentPlanId,
  rentPlanStatusLabels,
  tenantRentPaymentPlansPath,
  type RentPaymentPlan,
} from "@/lib/landlord/rent-payment-plans";
import { getCustomerUnreadMessageCount } from "@/lib/services/dashboard";
import { createClient } from "@/lib/supabase/server";
import {
  formatRentAmount,
  formatRentDate,
  formatRentMonth,
} from "../rent-display";
import { PlanDecision } from "./PlanDecision";
import { readTenantPaymentPlans } from "./read";
import styles from "./payment-plans.module.css";

export const metadata: Metadata = {
  title: "Rent payment plans | MitaSafi",
  robots: { index: false },
};
export const dynamic = "force-dynamic";

const rentPath = "/dashboard/rent";
const priority: Record<RentPaymentPlan["status"], number> = {
  proposed: 0,
  accepted: 1,
  complete: 2,
  declined: 3,
  withdrawn: 3,
  stale: 3,
};

function PlanCard({
  plan,
  today,
  position,
}: {
  plan: RentPaymentPlan;
  today: string;
  position: number;
}) {
  const month = formatRentMonth(plan.period);
  const title = `${month} rent`;
  const inProgress = plan.status === "accepted";
  const offered = plan.status === "proposed";
  const next = inProgress
    ? plan.installments.find(({ remaining }) => remaining > 0)
    : undefined;
  const total =
    plan.installments.reduce(
      (cents, item) => cents + Math.round(item.amount * 100),
      0,
    ) / 100;
  const currency = plan.currency ?? "KES";
  const onlineMinimum = 1;
  const canPay = next && plan.balance >= onlineMinimum;
  const checkoutHref = `${rentPath}?${new URLSearchParams({ lease: plan.lease_id, period: plan.period })}#rent-payment-heading`;

  return (
    <li
      className={styles.card}
      aria-labelledby={`rent-plan-${plan.id}`}
      style={{ animationDelay: `${Math.min(position, 4) * 35}ms` }}
    >
      <div className={styles.cardHeading}>
        <div>
          <h2 id={`rent-plan-${plan.id}`}>{title}</h2>
          {plan.unit_label && (
            <p className={styles.muted}>Unit {plan.unit_label}</p>
          )}
        </div>
        <p className={styles.status}>
          {offered ? "Ready to review" : rentPlanStatusLabels[plan.status]}
        </p>
      </div>

      <dl className={styles.total}>
        <div>
          <dt>{inProgress ? "Still to pay" : "Plan amount"}</dt>
          <dd>
            {formatRentAmount(inProgress ? plan.balance : total, currency)}
          </dd>
        </div>
        {next && (
          <div>
            <dt>Left on next installment</dt>
            <dd>{formatRentAmount(next.remaining, currency)}</dd>
          </div>
        )}
      </dl>

      <ol className={styles.schedule} aria-label={`${month} payment schedule`}>
        {plan.installments.map((part, index) => (
          <li key={part.due_on} className={styles.installment}>
            <div>
              <strong>Payment {index + 1}</strong>
              <time dateTime={part.due_on}>{formatRentDate(part.due_on)}</time>
            </div>
            <div>
              <strong>{formatRentAmount(part.amount, currency)}</strong>
              {(inProgress || plan.status === "complete") && (
                <span
                  className={
                    part === next && part.due_on < today
                      ? styles.late
                      : undefined
                  }
                >
                  {part.remaining === 0
                    ? "Covered"
                    : part.remaining < part.amount
                      ? `${formatRentAmount(part.remaining, currency)} left`
                      : part === next && part.due_on < today
                        ? "Past due"
                        : part === next
                          ? "Up next"
                          : ""}
                </span>
              )}
            </div>
          </li>
        ))}
      </ol>

      {offered && (
        <p className={styles.muted}>
          Accept to agree to these amounts and dates. You approve each payment
          in M-Pesa.
        </p>
      )}
      {canPay && (
        <Link href={checkoutHref} className={styles.primary}>
          Pay next installment <ArrowRight aria-hidden="true" size={16} />
          <span className="sr-only"> for {month}</span>
        </Link>
      )}
      {next && !canPay && (
        <p className={styles.muted}>M-Pesa payments start at KES 1.</p>
      )}
      <PlanDecision id={plan.id} offered={offered} label={month} />
    </li>
  );
}

export default async function TenantPaymentPlansPage({
  searchParams,
}: {
  searchParams?: Promise<{ bill?: string | string[] }>;
}) {
  const query = await searchParams;
  const filtered = rentPlanId.safeParse(query?.bill);
  const selectedBill = filtered.success ? filtered.data : undefined;
  const path = selectedBill
    ? `${tenantRentPaymentPlansPath}?${new URLSearchParams({ bill: selectedBill })}`
    : tenantRentPaymentPlansPath;
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  if (authError || !user)
    redirect(`/login?redirectTo=${encodeURIComponent(path)}`);

  const [{ data: profile }, unreadMessageCount, data] = await Promise.all([
    supabase
      .from("profiles")
      .select("full_name,email,avatar_url")
      .eq("id", user.id)
      .maybeSingle(),
    getCustomerUnreadMessageCount(user.id),
    readTenantPaymentPlans(user.id, selectedBill),
  ]);
  const shell = {
    userId: user.id,
    name: profile?.full_name || user.email?.split("@")[0] || "You",
    email: profile?.email || user.email || "",
    avatarUrl: profile?.avatar_url ?? null,
    unreadMessageCount,
  };
  const plans = data?.plans.toSorted(
    (a, b) => priority[a.status] - priority[b.status],
  );

  return (
    <CustomerDashboardShell profile={shell}>
      <article className={`${homeFont.variable} ${styles.page}`}>
        <header className={styles.heading}>
          <Link href={rentPath} className={styles.link}>
            <ArrowLeft aria-hidden="true" size={16} /> My home
          </Link>
          <h1>Rent payment plans</h1>
          {selectedBill && (
            <Link href={tenantRentPaymentPlansPath} className={styles.link}>
              All payment plans
            </Link>
          )}
        </header>
        {!plans || !data ? (
          <section className={styles.card} aria-labelledby="rent-plans-error">
            <h2 id="rent-plans-error">Couldn’t load payment plans</h2>
            <a href={path} className={styles.link}>
              Try again
            </a>
          </section>
        ) : plans.length === 0 ? (
          <section className={styles.card} aria-labelledby="rent-plans-empty">
            <h2 id="rent-plans-empty">
              {selectedBill ? "No plan for this bill" : "No payment plans yet"}
            </h2>
            <p className={styles.muted}>
              Any plan your landlord offers will appear here.
            </p>
          </section>
        ) : (
          <ul className={styles.plans}>
            {plans.map((plan, index) => (
              <PlanCard
                plan={plan}
                today={data.today}
                position={index}
                key={plan.id}
              />
            ))}
          </ul>
        )}
      </article>
    </CustomerDashboardShell>
  );
}
