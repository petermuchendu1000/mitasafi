import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { readOwnedRows } from "@/lib/supabase/read-owned-rows";
import {
  civilFromISO,
  formatCivil,
  nairobiToday,
} from "@/lib/landlord/rent-status";
import { buildStatement, type StatementLease } from "@/lib/landlord/statement";
import { tenancySummary } from "@/lib/tenant/summary";
import { tenantHomeReturnPath, tenantHomeSelection } from "@/lib/tenant/home-navigation";
import { readLeaseConversation } from "@/lib/tenant/lease-messages";
import { getMyHomeContact } from "@/lib/tenant/resident-contact";
import { getLeaseAgreementHref } from "@/lib/landlord/lease-agreements";
import { readTenantRentBilling } from "@/lib/payments/palpluss-rent";
import { getCustomerUnreadMessageCount } from "@/lib/services/dashboard";
import { CustomerDashboardShell } from "@/components/dashboard/services";
import { RentClient } from "./RentClient";
import { readTenantPaymentPlans } from "./payment-plans/read";
import { readTenantTaxInvoices } from "./tax-invoices/read";
import { readTenantRepairOverview } from "./repair-overview";

export const metadata: Metadata = { title: "My home | MitaSafi" };

const rowsPerRead = 200;

function daysTo(from: string, to: string) {
  return (Date.parse(to) - Date.parse(from)) / 86_400_000;
}

function isCurrentLease(
  lease: { status: string | null; start_date: string; end_date: string | null },
  day: string,
) {
  return (
    lease.status === "active" &&
    lease.start_date <= day &&
    (!lease.end_date || lease.end_date >= day)
  );
}

export default async function RentPage({
  searchParams,
}: {
  searchParams?: Promise<{
    lease?: string | string[];
    period?: string | string[];
    tab?: string | string[];
    repair?: string | string[];
    repairPage?: string | string[];
  }>;
}) {
  const selection = tenantHomeSelection(await searchParams);
  const {
    leaseId: requestedLease,
    period: requestedPeriod,
    repairId: requestedRepair,
    repairsTab,
    hasExplicitLease,
  } = selection;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    const destination = tenantHomeReturnPath(selection);
    redirect(`/login?redirectTo=${encodeURIComponent(destination)}`);
  }

  const [{ data: profile }, unreadMessageCount, tenantRows] = await Promise.all(
    [
      supabase
        .from("profiles")
        .select("full_name, email, avatar_url")
        .eq("id", user.id)
        .maybeSingle(),
      getCustomerUnreadMessageCount(user.id),
      readOwnedRows((after) => {
        // tenant_self links the account to its tenancy records without exposing landlord notes.
        const query = supabase
          .from("tenant_self")
          .select("id, phone")
          .order("id")
          .limit(rowsPerRead);
        return after ? query.gt("id", after) : query;
      }),
    ],
  );
  const shell = {
    userId: user.id,
    name: profile?.full_name || user.email?.split("@")[0] || "You",
    email: profile?.email || user.email || "",
    avatarUrl: profile?.avatar_url ?? null,
    unreadMessageCount,
  };
  const statusPage = (
    state: "unavailable" | "not-a-tenant" | "no-lease" | "lease-unavailable",
  ) => (
    <CustomerDashboardShell profile={shell}>
      <RentClient state={state} />
    </CustomerDashboardShell>
  );

  if (!tenantRows) return statusPage("unavailable");
  const tenants = new Map(
    tenantRows.flatMap((tenant) =>
      tenant.id ? [[tenant.id, tenant] as const] : [],
    ),
  );
  if (tenants.size === 0) return statusPage("not-a-tenant");

  const leases = await readOwnedRows((after) => {
    const query = supabase
      .from("leases")
      .select(
        "id, tenant_id, unit_id, landlord_id, status, start_date, end_date, terminated_at, monthly_rent, rent_due_day, grace_period_days, deposit_amount, deposit_status, deposit_refunded, deposit_deducted, notice_period_months, lease_document_url",
      )
      .in("tenant_id", [...tenants.keys()])
      .order("id")
      .limit(rowsPerRead);
    return after ? query.gt("id", after) : query;
  });
  if (!leases) return statusPage("unavailable");
  if (leases.length === 0) return statusPage("no-lease");

  const today = nairobiToday();
  const day = formatCivil(today);
  const currentPeriod = day.slice(0, 7);

  function effectiveEnd(lease: NonNullable<typeof leases>[number]) {
    if (lease.status !== "terminated" || !lease.terminated_at)
      return lease.end_date;
    const time = new Date(lease.terminated_at);
    if (Number.isNaN(time.valueOf())) return lease.end_date;
    const ended = formatCivil(nairobiToday(time));
    return lease.end_date && lease.end_date < ended ? lease.end_date : ended;
  }
  const currentLease = leases
    .sort((a, b) => b.start_date.localeCompare(a.start_date))
    .find((row) => isCurrentLease(row, day));
  const selectedLease = leases.find((row) => row.id === requestedLease);
  if (hasExplicitLease && !selectedLease && !repairsTab) {
    return statusPage("lease-unavailable");
  }
  const lease = selectedLease ?? currentLease ?? leases[0];
  const end = effectiveEnd(lease);
  const leaseIsCurrent = isCurrentLease(lease, day);
  const repairLeaseMatches = !hasExplicitLease || Boolean(selectedLease);
  const repairPage = selectedLease ? selection.repairPage : undefined;

  const [
    unitRows,
    payments,
    repairs,
    checkout,
    paymentPlans,
    taxInvoices,
    residentContact,
    leaseDocumentUrl,
    leaseConversation,
  ] = await Promise.all([
    readOwnedRows((after) => {
      const query = supabase
        .from("units")
        .select("id, unit_number, building_id, bedrooms, bathrooms, currency")
        .in("id", [...new Set(leases.map(({ unit_id }) => unit_id))])
        .order("id")
        .limit(rowsPerRead);
      return after ? query.gt("id", after) : query;
    }),
    readOwnedRows((after) => {
      const query = supabase
        .from("payments")
        .select(
          "id, amount, payment_type, status, payment_date, payment_method, reference_number, mpesa_receipt, period_year, period_month",
        )
        .eq("lease_id", lease.id)
        .order("id")
        .limit(rowsPerRead);
      return after ? query.gt("id", after) : query;
    }),
    readTenantRepairOverview(supabase, {
      lease,
      day,
      leaseEnd: end,
      canRespond: leaseIsCurrent && repairLeaseMatches,
      requestedRepair: repairLeaseMatches ? requestedRepair : undefined,
      repairPage,
    }),
    readTenantRentBilling(user.id, lease.id).catch(() => null),
    readTenantPaymentPlans(user.id, undefined, 800),
    readTenantTaxInvoices(user.id, 1, 0, 800),
    leaseIsCurrent && repairLeaseMatches
      ? getMyHomeContact(user.id, lease.id)
      : null,
    getLeaseAgreementHref(user.id, lease.id, lease.lease_document_url ?? null),
    leaseIsCurrent && repairLeaseMatches
      ? readLeaseConversation(user.id, lease.id, { summaryOnly: true })
      : null,
  ]);
  if (!unitRows) return statusPage("unavailable");
  const leaseMessagesAvailable =
    leaseConversation?.outcome === "ok" &&
    leaseConversation.participant === "resident" &&
    (leaseConversation.canSend || leaseConversation.hasMessages);
  const repairOnly = !payments || !checkout;
  const units = new Map(unitRows.map((unit) => [unit.id, unit]));
  const unit = units.get(lease.unit_id);
  const buildingIds = [
    ...new Set(unitRows.flatMap(({ building_id }) => building_id ? [building_id] : [])),
  ];
  const [buildingRows, receipts] = await Promise.all([
    buildingIds.length
      ? readOwnedRows((after) => {
          const query = supabase
            .from("buildings")
            .select("id, name, area, access_instructions")
            .in("id", buildingIds)
            .order("id")
            .limit(rowsPerRead);
          return after ? query.gt("id", after) : query;
        })
      : [],
    payments?.some(
      (payment) =>
        payment.payment_type === "rent" &&
        payment.status === "confirmed" &&
        payment.payment_method === "mpesa",
    )
      ? (async () => {
          const admin = createAdminClient();
          return readOwnedRows((after) => {
            const query = admin
              .from("tenant_rent_receipts")
              .select(
                "id:attempt_id,payment_id,attempt:tenant_rent_payment_attempts!inner(id)",
              )
              .eq("attempt.actor_id", user.id)
              .eq("attempt.lease_id", lease.id)
              .order("attempt_id")
              .limit(rowsPerRead);
            return after ? query.gt("attempt_id", after) : query;
          });
        })().catch(() => null)
      : null,
  ]);
  const buildings = new Map(buildingRows?.map((row) => [row.id, row]));
  const building = unit?.building_id ? buildings.get(unit.building_id) : undefined;
  const receiptIds = new Map(
    receipts?.map(({ id, payment_id }) => [payment_id, id]),
  );

  const issued =
    !repairOnly && checkout?.billing?.active ? checkout.billing : null;
  const currentBill = issued?.bills.find(
    (bill) => bill.period === currentPeriod,
  );
  const checkoutPeriod =
    requestedLease === lease.id &&
    issued?.bills.some(({ period }) => period === requestedPeriod)
      ? requestedPeriod
      : undefined;
  const billCurrencyByPeriod = new Map(
    issued?.bills.map((bill) => [bill.period, bill.currency]),
  );
  const currency = currentBill?.currency ?? unit?.currency ?? "";
  const hasEnded = ["expired", "terminated", "renewed"].includes(
    lease.status ?? "",
  );

  const shaped = {
    id: lease.id,
    unit_label: unit?.unit_number ?? "—",
    building_label: building?.name ?? "",
    start_date: lease.start_date,
    end_date: end,
    billingEndUnknown: hasEnded && !end,
    monthly_rent: Number(lease.monthly_rent ?? 0),
    rent_due_day: lease.rent_due_day ?? 5,
    grace_period_days: lease.grace_period_days ?? 0,
    deposit_amount: Number(lease.deposit_amount ?? 0),
    deposit_status: lease.deposit_status,
    deposit_refunded: Number(lease.deposit_refunded ?? 0),
    deposit_deducted: Number(lease.deposit_deducted ?? 0),
  } satisfies StatementLease & {
    deposit_status: string | null;
    deposit_refunded: number;
    deposit_deducted: number;
  };
  const shapedPayments = (payments ?? [])
    .sort(
      (a, b) =>
        (b.payment_date ?? "").localeCompare(a.payment_date ?? "") ||
        b.id.localeCompare(a.id),
    )
    .map((row) => ({ ...row, amount: Number(row.amount) }));
  const summary = tenancySummary(shaped, shapedPayments, today);
  if (currentBill) {
    const daysLate =
      currentBill.balance > 0
        ? Math.max(0, daysTo(currentBill.graceEndsOn, day))
        : 0;
    summary.due = currentBill.amount;
    summary.paid = currentBill.paid;
    summary.balance = currentBill.balance;
    summary.dueDate = civilFromISO(currentBill.dueOn) ?? summary.dueDate;
    summary.graceEndsOn =
      civilFromISO(currentBill.graceEndsOn) ?? summary.graceEndsOn;
    summary.daysUntilDue = daysTo(day, currentBill.dueOn);
    summary.daysLate = daysLate;
    summary.status =
      summary.balance <= 0
        ? "paid"
        : summary.paid > 0 || (currentBill.creditApplied ?? 0) > 0
          ? "partial"
          : daysLate > 0
            ? "overdue"
            : "pending";
  }
  const statement = buildStatement(
    shaped,
    shapedPayments,
    today,
    36,
    checkout?.billing && !repairOnly
      ? {
          startsOn: checkout.billing.startsOn,
          bills: checkout.billing.bills.map((bill) => ({
            ...bill,
            cashPaid: bill.paid,
            periodStart: `${bill.period}-01`,
          })),
          creditBalances: checkout.billing.creditBalances,
        }
      : undefined,
  );

  return (
    <CustomerDashboardShell profile={shell}>
      <RentClient
        key={`${lease.id}:${requestedPeriod ?? "current"}:${repairsTab ? (requestedRepair ?? "repairs") : "rent"}:${repairPage ?? 0}`}
        state="ok"
        leaseId={lease.id}
        initialPeriod={checkoutPeriod}
        initialRepairs={repairsTab || repairOnly}
        repairOnly={repairOnly}
        repairReportingAllowed={Boolean(unit && leaseIsCurrent && repairLeaseMatches)}
        {...repairs}
        requestedRepairUnavailable={
          repairs.requestedRepairUnavailable || Boolean(requestedRepair && !repairLeaseMatches)
        }
        leaseOptions={leases.map((item) => {
          const optionUnit = units.get(item.unit_id);
          const optionBuilding = optionUnit?.building_id
            ? buildings.get(optionUnit.building_id)
            : undefined;
          return {
            id: item.id,
            unitNumber: optionUnit?.unit_number ?? null,
            buildingLabel:
              [optionBuilding?.name, optionBuilding?.area].filter(Boolean).join(", ") || null,
            startsOn: item.start_date,
          };
        })}
        primaryLease={currentLease?.id === lease.id}
        tenantPhone={tenants.get(lease.tenant_id)?.phone ?? null}
        currency={currency}
        issuedBilling={issued !== null}
        hasPlanProposal={paymentPlans?.plans.some(
          ({ status }) => status === "proposed",
        )}
        hasTaxInvoices={Boolean(taxInvoices?.count)}
        hasCurrentBill={Boolean(currentBill)}
        unitNumber={unit?.unit_number ?? null}
        buildingName={building?.name ?? null}
        area={building?.area ?? null}
        accessInstructions={building?.access_instructions ?? null}
        bedrooms={unit?.bedrooms ?? null}
        bathrooms={unit?.bathrooms ? Number(unit.bathrooms) : null}
        monthlyRent={shaped.monthly_rent}
        rentDueDay={lease.rent_due_day}
        gracePeriodDays={shaped.grace_period_days}
        leaseStart={lease.start_date}
        leaseEnd={end}
        leaseStatus={lease.status ?? "draft"}
        noticePeriodMonths={lease.notice_period_months ?? null}
        residentContact={residentContact}
        buildingNoticesAvailable={Boolean(building && repairLeaseMatches)}
        leaseMessagesAvailable={leaseMessagesAvailable}
        leaseDocumentUrl={leaseDocumentUrl}
        depositAmount={shaped.deposit_amount}
        summary={summary}
        statement={statement}
        payments={shapedPayments.map((p) => {
          const month =
            p.period_year && p.period_month
              ? `${p.period_year}-${String(p.period_month).padStart(2, "0")}`
              : null;
          return {
            id: p.id,
            amount: p.amount,
            type: p.payment_type ?? "rent",
            status: p.status ?? "pending",
            date: p.payment_date,
            receipt: p.mpesa_receipt,
            receiptAttemptId:
              p.status === "confirmed" ? receiptIds.get(p.id) : undefined,
            reference: p.reference_number,
            method: p.payment_method,
            period: month,
            currency:
              p.payment_type === "rent" && month
                ? (billCurrencyByPeriod.get(month) ?? unit?.currency ?? "")
                : (unit?.currency ?? ""),
          };
        })}
        today={day}
      />
    </CustomerDashboardShell>
  );
}
