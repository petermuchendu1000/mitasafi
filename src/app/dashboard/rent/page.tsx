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
import { tenantRepairHref, tenantRepairNavigation } from "@/lib/tenant/repairs";
import { readTenantRentBilling } from "@/lib/payments/palpluss-rent";
import { rentPlanId } from "@/lib/landlord/rent-payment-plans";
import { getCustomerUnreadMessageCount } from "@/lib/services/dashboard";
import { CustomerDashboardShell } from "@/components/dashboard/services";
import { RentClient } from "./RentClient";
import { readTenantPaymentPlans } from "./payment-plans/read";
import { readTenantTaxInvoices } from "./tax-invoices/read";

export const metadata: Metadata = { title: "My home | MitaSafi" };

const rowsPerRead = 200;
const repairColumns =
  "id, lease_id, title, category, status, urgency, reported_at, completed_at, scheduled_date, scheduled_time_slot, visit_version, visit_response, completion_version, completion_response";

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
  }>;
}) {
  const query = await searchParams;
  const parsedLease = rentPlanId.safeParse(query?.lease);
  const requestedLease = parsedLease.success
    ? parsedLease.data.toLowerCase()
    : undefined;
  const repairNavigation = tenantRepairNavigation(query);
  const repairsTab = repairNavigation !== null;
  const requestedRepair = repairNavigation?.repair;
  const requestedPeriod =
    typeof query?.period === "string" &&
    /^\d{4}-(0[1-9]|1[0-2])$/.test(query.period)
      ? query.period
      : undefined;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    const destination = repairNavigation
      ? tenantRepairHref(repairNavigation)
      : requestedLease && requestedPeriod
        ? `/dashboard/rent?${new URLSearchParams({ lease: requestedLease, period: requestedPeriod })}#rent-payment-heading`
        : "/dashboard/rent";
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
  const statusPage = (state: "unavailable" | "not-a-tenant" | "no-lease") => (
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
  const lease =
    (requestedLease ? leases.find((row) => row.id === requestedLease) : null) ??
    currentLease ??
    leases[0];
  const repairScope = () =>
    supabase
      .from("maintenance_requests")
      .select(repairColumns)
      .eq("tenant_id", lease.tenant_id)
      .eq("unit_id", lease.unit_id)
      .eq("landlord_id", lease.landlord_id)
      .or(`lease_id.eq.${lease.id},lease_id.is.null`);

  const [
    unitRows,
    payments,
    { data: maintenance, error: maintenanceError },
    selectedRepair,
    checkout,
    paymentPlans,
    taxInvoices,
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
    repairScope()
      .order("reported_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(20),
    requestedRepair && (!requestedLease || requestedLease === lease.id)
      ? repairScope().eq("id", requestedRepair).maybeSingle()
      : Promise.resolve(null),
    readTenantRentBilling(user.id, lease.id).catch(() => null),
    readTenantPaymentPlans(user.id, undefined, 800),
    readTenantTaxInvoices(user.id, 1, 0, 800),
  ]);
  if (!unitRows) return statusPage("unavailable");
  const repairOnly = !payments || !checkout;
  const highlightedRepair = selectedRepair?.data ?? null;
  const repairRows = highlightedRepair
    ? [
        highlightedRepair,
        ...(maintenance ?? []).filter(({ id }) => id !== highlightedRepair.id),
      ]
    : (maintenance ?? []);

  const units = new Map(unitRows.map((unit) => [unit.id, unit]));
  const unit = units.get(lease.unit_id);
  const [{ data: building }, receipts] = await Promise.all([
    unit?.building_id
      ? supabase
          .from("buildings")
          .select("name, area, access_instructions")
          .eq("id", unit.building_id)
          .maybeSingle()
      : { data: null },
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
  const receiptIds = new Map(
    receipts?.map(({ id, payment_id }) => [payment_id, id]),
  );

  const end = effectiveEnd(lease);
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
        key={`${lease.id}:${requestedPeriod ?? "current"}:${repairsTab ? (requestedRepair ?? "repairs") : "rent"}`}
        state="ok"
        leaseId={lease.id}
        initialPeriod={checkoutPeriod}
        initialRepairs={repairsTab || repairOnly}
        repairOnly={repairOnly}
        repairReportingAllowed={Boolean(
          unit &&
          isCurrentLease(lease, day) &&
          ((!repairsTab && !repairOnly) ||
            query?.lease === undefined ||
            requestedLease === lease.id),
        )}
        highlightedRepairId={highlightedRepair?.id}
        repairReadFailed={Boolean(maintenanceError || selectedRepair?.error)}
        requestedRepairUnavailable={Boolean(
          requestedRepair && !highlightedRepair && !selectedRepair?.error,
        )}
        leaseOptions={leases.map((item) => ({
          id: item.id,
          unitNumber: units.get(item.unit_id)?.unit_number ?? null,
          startsOn: item.start_date,
        }))}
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
        leaseDocumentUrl={lease.lease_document_url ?? null}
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
        maintenance={repairRows.map((m) => ({
          id: m.id,
          title: m.title,
          category: m.category,
          status: m.status,
          urgency: m.urgency,
          reportedAt: m.reported_at,
          completedAt: m.completed_at,
          supportsPhotos: Boolean(m.lease_id),
          scheduledDate: m.scheduled_date,
          scheduledTimeSlot: m.scheduled_time_slot,
          visit:
            m.lease_id === lease.id && m.visit_version
              ? {
                  version: m.visit_version,
                  response:
                    m.visit_response === "confirmed" ||
                    m.visit_response === "change_requested"
                      ? m.visit_response
                      : null,
                }
              : undefined,
          completion:
            m.lease_id === lease.id && m.completion_version
              ? {
                  version: m.completion_version,
                  response:
                    m.completion_response === "fixed" ||
                    m.completion_response === "needs_attention"
                      ? m.completion_response
                      : null,
                }
              : undefined,
        }))}
        today={day}
      />
    </CustomerDashboardShell>
  );
}
