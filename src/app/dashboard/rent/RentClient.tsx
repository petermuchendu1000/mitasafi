"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { RepairPhotos } from "@/components/dashboard/repair-photos";
import {
  ArrowRight,
  Bell,
  Home,
  FileText,
  Megaphone,
  MessageSquare,
  Wrench,
  CalendarClock,
  KeyRound,
} from "lucide-react";
import { tenantDepositsPath } from "@/lib/landlord/lease-deposits";
import type { Statement } from "@/lib/landlord/statement";
import { tenantRentEtimsPath } from "@/lib/landlord/rent-etims";
import { tenantRentPaymentPlansPath } from "@/lib/landlord/rent-payment-plans";
import { tenantUtilitiesPath } from "@/lib/landlord/utility-invoices";
import { labelFor, maintenanceStatusLabels } from "@/lib/landlord/labels";
import { OPEN_MAINTENANCE_STATUSES } from "@/lib/landlord/portfolio";
import { repairSlotLabel } from "@/lib/landlord/repair-workflow";
import { canRespondToRepairCompletionDate } from "@/lib/repairs/completion";
import { canRespondOnRepairVisitDate } from "@/lib/repairs/visit";
import { duePhrase, type TenancySummary } from "@/lib/tenant/summary";
import { tenantClaimPath, tenantHomePath } from "@/lib/tenant/account-link";
import type { ResidentContact } from "@/lib/tenant/resident-contact";
import workspace from "../workspace.module.css";
import { submitRepairRequest } from "./actions";
import {
  REPAIR_CATEGORIES,
  REPAIR_URGENCIES,
  CATEGORY_LABEL,
  tenantRepairHref,
} from "@/lib/tenant/repairs";
import { RentCheckout } from "./RentCheckout";
import { IssuedRentStatement } from "./IssuedRentStatement";
import {
  RepairCompletion,
  type TenantRepairCompletion,
} from "./RepairCompletion";
import { RepairVisit, type TenantVisitResponse } from "./RepairVisit";
import type {
  AwaitingRepairResponse,
  TenantRepairHistory,
} from "./repair-overview";
import {
  formatRentAmount,
  formatRentDate,
  formatRentMonth,
} from "./rent-display";

export interface RentPayment {
  id: string;
  amount: number;
  type: string;
  status: string;
  date: string | null;
  receipt: string | null;
  receiptAttemptId?: string | null;
  reference?: string | null;
  method?: string | null;
  period?: string | null;
  currency?: string;
}

function PaymentReference({ payment }: { payment: RentPayment }) {
  const reference = payment.receipt || payment.reference;
  if (!reference) return "—";
  const code = <code className="break-all">{reference}</code>;
  return payment.status === "confirmed" && payment.receiptAttemptId ? (
    <a
      href={`/api/payments/rent/receipts/${payment.receiptAttemptId}`}
      className="inline-flex min-h-11 items-center font-semibold text-brand-700 underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
      aria-label={`View M-Pesa receipt ${reference}`}
    >
      {code}
    </a>
  ) : (
    code
  );
}

export interface TenantRepair {
  id: string;
  supportsPhotos?: boolean;
  title: string | null;
  description?: string | null;
  category: string | null;
  status: string | null;
  urgency: string | null;
  reportedAt: string | null;
  completedAt: string | null;
  scheduledDate: string | null;
  scheduledTimeSlot: string | null;
  visit?: TenantVisitResponse;
  completion?: TenantRepairCompletion;
}

const repairLinkClass =
  "inline-flex min-h-11 items-center rounded-sm font-semibold text-brand-700 underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700";

function AwaitingRepairs({
  leaseId,
  repairs,
}: {
  leaseId: string;
  repairs: AwaitingRepairResponse[];
}) {
  return (
    <section
      aria-labelledby="awaiting-repairs-heading"
      className="rounded-xl border border-gray-200 bg-white"
    >
      <h2
        id="awaiting-repairs-heading"
        className="px-4 pt-4 text-base font-semibold text-gray-900 sm:px-5"
      >
        Repairs awaiting your response
      </h2>
      <ul className="divide-y divide-gray-100 px-4 sm:px-5">
        {repairs.map((repair) => {
          const visit = repair.kind === "visit";
          const slot = visit ? repairSlotLabel(repair.slot) : "";
          return (
            <li key={repair.id} className="py-1">
              <Link
                href={tenantRepairHref({ lease: leaseId, repair: repair.id })}
                className="group flex min-h-11 items-center justify-between gap-3 rounded-sm py-2 text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
              >
                <span className="min-w-0">
                  <span className="block break-words font-semibold text-brand-700 underline underline-offset-4">
                    {visit ? "Respond to visit" : "Give repair feedback"}
                    <span className="sr-only"> for </span>
                    <span aria-hidden="true"> · </span>
                    {repair.title || "Repair"}
                  </span>
                  {visit && (
                    <span className="mt-0.5 block text-gray-600">
                      <time dateTime={repair.date}>
                        {formatRentDate(repair.date)}
                      </time>
                      {slot ? ` · ${slot}` : ""}
                    </span>
                  )}
                </span>
                <ArrowRight
                  aria-hidden="true"
                  size={16}
                  className="shrink-0 text-brand-700"
                />
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/**
 * No <main> here. This renders INSIDE CustomerDashboardShell, which already
 * provides the main landmark — a second one gives the page two, and a screen
 * reader user then has to guess which is the content.
 */
function RepairForm({
  leaseId,
  home,
  residentContact,
  onOpen,
  onDone,
}: {
  leaseId: string;
  home: string;
  residentContact?: ResidentContact | null;
  onOpen: () => void;
  onDone: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState("plumbing");
  const [urgency, setUrgency] = useState("normal");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [preferredTime, setPreferredTime] = useState("");
  const [access, setAccess] = useState("");
  const [error, setError] = useState<{
    text: string;
    conflict?: boolean;
  } | null>(null);
  const [receipt, setReceipt] = useState<{
    id: string;
    replayed: boolean;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const submissionId = useRef<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const entry = useRef<HTMLButtonElement>(null);
  const receiptLink = useRef<HTMLAnchorElement>(null);
  const returnToEntry = useRef(false);

  useEffect(() => {
    if (open) heading.current?.focus();
    else if (receipt) receiptLink.current?.focus();
    else if (returnToEntry.current) {
      returnToEntry.current = false;
      entry.current?.focus();
    }
  }, [open, receipt]);

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current || error?.conflict) return;

    inFlight.current = true;
    setBusy(true);
    setError(null);
    try {
      submissionId.current ??= crypto.randomUUID();
      const result = await submitRepairRequest({
        leaseId,
        submissionId: submissionId.current,
        category,
        title,
        description,
        urgency,
        preferredTime,
        accessInstructions: access,
      });
      if (!result.success) {
        setError({
          text: result.error,
          conflict: result.reason === "conflict",
        });
        return;
      }
      submissionId.current = null;
      setOpen(false);
      setReceipt({ id: result.requestId, replayed: result.replayed });
      setCategory("plumbing");
      setUrgency("normal");
      setTitle("");
      setDescription("");
      setPreferredTime("");
      setAccess("");
    } catch {
      setError({
        text: "We couldn’t confirm your request. Try sending it again.",
      });
      return;
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
    onDone();
  }

  if (!open) {
    return (
      <div className="space-y-3 border-b border-gray-200 px-4 py-4 sm:px-5">
        {receipt && (
          <div className="space-y-1">
            <p role="status" className="text-sm font-semibold text-teal-800">
              {receipt.replayed
                ? "Repair request already sent."
                : "Repair request sent."}
            </p>
            <Link
              ref={receiptLink}
              href={tenantRepairHref({ lease: leaseId, repair: receipt.id })}
              className="inline-flex min-h-11 items-center gap-2 rounded-sm text-sm font-semibold text-brand-700 underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
            >
              View repair <ArrowRight aria-hidden="true" size={16} />
            </Link>
            <p className="text-sm text-gray-600">
              Open the repair to add photos if helpful.
            </p>
          </div>
        )}
        <button
          ref={entry}
          type="button"
          onClick={() => {
            onOpen();
            setOpen(true);
            setReceipt(null);
          }}
          className={
            "inline-flex min-h-11 items-center rounded-lg px-4 py-2 text-sm font-semibold " +
            (receipt
              ? "border border-gray-300 text-gray-700"
              : "action-primary")
          }
        >
          {receipt ? "Report another repair" : "Report a repair"}
        </button>
      </div>
    );
  }

  return (
    <form
      aria-labelledby="repair-form-heading"
      aria-busy={busy}
      className="space-y-4 border-b border-gray-200 px-4 py-4 sm:px-5"
      onSubmit={send}
    >
      <div>
        <h2
          id="repair-form-heading"
          ref={heading}
          tabIndex={-1}
          className="text-base font-semibold text-gray-900"
        >
          Report a repair
        </h2>
        <p className="mt-1 break-words text-sm text-gray-600">For {home}</p>
      </div>
      <fieldset disabled={busy} className="min-w-0 space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label htmlFor="rp-cat" className="block text-xs text-gray-600">
              Category
            </label>
            <select
              id="rp-cat"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="mt-1 min-h-11 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-base sm:text-sm"
            >
              {REPAIR_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {CATEGORY_LABEL[c] ?? c}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="rp-urg" className="block text-xs text-gray-600">
              Urgency
            </label>
            <select
              id="rp-urg"
              value={urgency}
              onChange={(e) => setUrgency(e.target.value)}
              className="mt-1 min-h-11 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-base sm:text-sm"
            >
              {REPAIR_URGENCIES.map((u) => (
                <option key={u} value={u}>
                  {u === "emergency"
                    ? "Emergency"
                    : u[0].toUpperCase() + u.slice(1)}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label htmlFor="rp-title" className="block text-xs text-gray-600">
            What is wrong
          </label>
          <input
            id="rp-title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            required
            minLength={3}
            maxLength={200}
            className="mt-1 min-h-11 w-full rounded-lg border border-gray-300 px-3 py-2 text-base sm:text-sm"
            placeholder="Kitchen tap drips"
          />
        </div>

        <div>
          <label htmlFor="rp-desc" className="block text-xs text-gray-600">
            Details
          </label>
          <textarea
            id="rp-desc"
            rows={3}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            required
            minLength={10}
            maxLength={4000}
            className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-base sm:text-sm"
            placeholder="When it started, how bad it is."
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label htmlFor="rp-time" className="block text-xs text-gray-600">
              Best time (optional)
            </label>
            <input
              id="rp-time"
              value={preferredTime}
              onChange={(e) => setPreferredTime(e.target.value)}
              maxLength={200}
              className="mt-1 min-h-11 w-full rounded-lg border border-gray-300 px-3 py-2 text-base sm:text-sm"
              placeholder="Weekday mornings"
            />
          </div>
          <div>
            <label htmlFor="rp-acc" className="block text-xs text-gray-600">
              Access (optional)
            </label>
            <input
              id="rp-acc"
              value={access}
              onChange={(e) => setAccess(e.target.value)}
              maxLength={500}
              className="mt-1 min-h-11 w-full rounded-lg border border-gray-300 px-3 py-2 text-base sm:text-sm"
              placeholder="Please ring the doorbell"
            />
          </div>
        </div>

        {error && (
          <p role="alert" className="text-sm text-red-700">
            {error.text}
          </p>
        )}

        <div className="flex flex-wrap gap-2">
          {error?.conflict ? (
            <button
              type="button"
              onClick={() => {
                submissionId.current = null;
                setError(null);
              }}
              className="min-h-11 rounded-lg border border-gray-300 px-4 py-2 text-sm font-semibold text-gray-700"
            >
              Start a separate request
            </button>
          ) : (
            <button
              type="submit"
              className="action-primary min-h-11 rounded-lg px-4 py-2 text-sm font-semibold disabled:opacity-50"
            >
              {busy ? "Sending…" : error ? "Try again" : "Send request"}
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              returnToEntry.current = true;
              setOpen(false);
            }}
            className="min-h-11 rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 disabled:opacity-50"
          >
            Close
          </button>
        </div>
      </fieldset>
      <p className="text-sm text-gray-700">
        {residentContact ? (
          <>
            For an emergency,{" "}
            <a
              className={repairLinkClass}
              href={`tel:${residentContact.phone}`}
            >
              call {residentContact.name} at {residentContact.phone}
            </a>{" "}
            as well.
          </>
        ) : (
          "For an emergency, call your landlord too."
        )}
      </p>
    </form>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return <article className={`${workspace.home} max-w-5xl`} aria-labelledby="resident-home-title">{children}</article>;
}

function MyHomeHeading() {
  return <h1 className={workspace.heading} id="resident-home-title">My home</h1>;
}

function RentUpdatesLink() {
  return (
    <Link
      href="/dashboard/rent/updates"
      className="inline-flex min-h-11 w-fit items-center gap-2 rounded-sm text-sm font-semibold text-brand-700 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
    >
      <Bell aria-hidden="true" size={16} /> Rent updates
    </Link>
  );
}

function AddHomeLink() {
  return (
    <Link
      href={tenantClaimPath}
      className="inline-flex min-h-11 w-fit items-center gap-1.5 rounded-sm text-sm font-semibold text-brand-700 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
    >
      <KeyRound size={16} aria-hidden="true" /> Add another home
    </Link>
  );
}

function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-4 py-2 border-b border-gray-100 last:border-0">
      <dt className="text-sm text-gray-500">{k}</dt>
      <dd className="text-sm text-gray-900 text-right">{v}</dd>
    </div>
  );
}

type TabId = "pay" | "statement" | "payments" | "lease" | "repairs";

const rentTabs: { id: TabId; label: string }[] = [
  { id: "pay", label: "Pay" },
  { id: "statement", label: "Statement" },
  { id: "payments", label: "Payments" },
  { id: "lease", label: "Lease" },
  { id: "repairs", label: "Repairs" },
];

export interface RentOkProps {
  state: "ok";
  leaseId: string;
  initialPeriod?: string;
  initialRepairs?: boolean;
  highlightedRepairId?: string;
  repairReadFailed?: boolean;
  repairReportingAllowed?: boolean;
  repairOnly?: boolean;
  requestedRepairUnavailable?: boolean;
  awaitingRepairResponse?: AwaitingRepairResponse[];
  repairHistory?: TenantRepairHistory;
  residentContact?: ResidentContact | null;
  buildingNoticesAvailable?: boolean;
  leaseMessagesAvailable?: boolean;
  leaseOptions?: {
    id: string;
    unitNumber: string | null;
    buildingLabel?: string | null;
    startsOn: string;
  }[];
  primaryLease?: boolean;
  issuedBilling?: boolean;
  hasPlanProposal?: boolean;
  hasTaxInvoices?: boolean;
  hasCurrentBill?: boolean;
  currency?: string;
  tenantPhone: string | null;
  unitNumber: string | null;
  buildingName: string | null;
  area: string | null;
  accessInstructions: string | null;
  bedrooms: number | null;
  bathrooms: number | null;
  monthlyRent: number;
  rentDueDay: number | null;
  gracePeriodDays: number;
  leaseStart: string;
  leaseEnd: string | null;
  leaseStatus: string;
  noticePeriodMonths: number | null;
  leaseDocumentUrl: string | null;
  depositAmount: number;
  summary: TenancySummary;
  statement: Statement;
  payments: RentPayment[];
  maintenance: TenantRepair[];
  today: string;
}

export function RentClient(
  props:
    | { state: "not-a-tenant" }
    | { state: "no-lease" }
    | { state: "lease-unavailable" }
    | { state: "unavailable" }
    | RentOkProps,
) {
  const [selectedTab, setTab] = useState<TabId>(
    props.state === "ok" && (props.initialRepairs || props.repairOnly)
      ? "repairs"
      : "pay",
  );
  const [billPeriod, setBillPeriod] = useState(
    props.state === "ok" ? props.initialPeriod : undefined,
  );
  const router = useRouter();
  const highlightedRepair = useRef<HTMLLIElement>(null);
  const historyHeading = useRef<HTMLHeadingElement>(null);
  const highlightId =
    props.state === "ok" ? props.highlightedRepairId : undefined;
  const historyPage =
    props.state === "ok" ? props.repairHistory?.page : undefined;

  useEffect(() => {
    if (highlightId) highlightedRepair.current?.focus();
    else if (window.location.hash === "#repair-history-heading") {
      historyHeading.current?.focus();
    }
  }, [highlightId, historyPage]);

  if (props.state === "unavailable") {
    return (
      <Shell>
        <MyHomeHeading />
        <div className="space-y-3 rounded-xl border border-gray-200 bg-white p-5">
          <p role="status" className="text-sm text-gray-700">
            We couldn’t load your rent information.
          </p>
          <button
            type="button"
            className="min-h-11 text-sm font-semibold text-teal-700"
            onClick={() => router.refresh()}
          >
            Try again
          </button>
        </div>
        <RentUpdatesLink />
      </Shell>
    );
  }

  if (props.state === "not-a-tenant") {
    return (
      <Shell>
        <MyHomeHeading />
        <section
          aria-labelledby="rent-link-heading"
          className="max-w-lg space-y-4 rounded-xl border border-gray-200 bg-white p-5 sm:p-7"
        >
          <KeyRound size={24} className="text-brand-700" aria-hidden="true" />
          <div className="space-y-2">
            <h2
              id="rent-link-heading"
              className="text-lg font-semibold text-gray-900"
            >
              Link your home
            </h2>
            <p className="text-sm leading-6 text-gray-600">
              Ask your landlord for an invite code to see your lease and rent
              here.
            </p>
          </div>
          <Link
            href={tenantClaimPath}
            className="action-primary inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold sm:w-fit"
          >
            Enter invite code <ArrowRight size={17} aria-hidden="true" />
          </Link>
        </section>
      </Shell>
    );
  }

  if (props.state === "no-lease") {
    return (
      <Shell>
        <MyHomeHeading />
        <div className="bg-white rounded-xl border border-gray-200 p-5">
          <p className="text-sm text-gray-700">
            There’s no lease to show yet. Ask your landlord when it will be
            ready.
          </p>
        </div>
        <div className="flex flex-wrap gap-x-4">
          <RentUpdatesLink />
          <AddHomeLink />
        </div>
      </Shell>
    );
  }

  if (props.state === "lease-unavailable") {
    return (
      <Shell>
        <MyHomeHeading />
        <section className="max-w-lg space-y-2 rounded-xl border border-gray-200 bg-white p-5">
          <h2 className="text-lg font-semibold text-gray-900">
            This lease is unavailable
          </h2>
          <Link href={tenantHomePath} className={`${repairLinkClass} text-sm`}>
            Choose a home
          </Link>
        </section>
      </Shell>
    );
  }

  const {
    leaseId,
    leaseOptions = [],
    awaitingRepairResponse = [],
    repairHistory,
    residentContact,
    issuedBilling = false,
    hasPlanProposal = false,
    hasTaxInvoices = false,
    hasCurrentBill = false,
    currency,
    unitNumber,
    buildingName,
    area,
    accessInstructions,
    bedrooms,
    bathrooms,
    monthlyRent,
    rentDueDay,
    gracePeriodDays,
    leaseStart,
    leaseEnd,
    leaseStatus,
    noticePeriodMonths,
    leaseDocumentUrl,
    depositAmount,
    summary,
    statement,
    payments,
    maintenance,
    tenantPhone,
    today,
  } = props;

  const tab = props.repairOnly ? "repairs" : selectedTab;
  const visibleTabs = props.repairOnly
    ? rentTabs.filter(({ id }) => id === "repairs")
    : rentTabs;
  const liveLease =
    leaseStatus === "active" &&
    leaseStart <= today &&
    (!leaseEnd || leaseEnd >= today);
  const canReportRepair = liveLease && props.repairReportingAllowed !== false;
  const closedLease =
    leaseStatus === "expired" ||
    leaseStatus === "terminated" ||
    leaseStatus === "renewed" ||
    (leaseEnd !== null && leaseEnd < today);
  const hasRentCharge = Math.round(summary.due * 100) > 0;
  const hasRentBalance = Math.round(summary.balance * 100) > 0;
  const showingRepairs = tab === "repairs";
  const formatAmount = (value: number) => formatRentAmount(value, currency);
  const leaseDepositHref = `${tenantDepositsPath}?${new URLSearchParams({ lease: leaseId })}`;
  const owingTone = !hasRentBalance
    ? "text-teal-700"
    : summary.daysLate > 0
      ? "text-red-700"
      : "text-amber-900";
  const homeDetails = [
    unitNumber ? `Unit ${unitNumber}` : null,
    buildingName,
    area,
    bedrooms ? `${bedrooms} bed` : null,
    bathrooms ? `${bathrooms} bath` : null,
  ].filter(Boolean).join(" · ");

  return (
    <Shell>
      <header className={workspace.headline}>
        <div className="min-w-0 break-words">
          <MyHomeHeading />
          {homeDetails && <p className={workspace.description}>{homeDetails}</p>}
          <p className="mt-2 text-sm font-semibold text-[var(--workspace-accent)]">
            <span className="capitalize">{leaseStatus.replace(/_/g, " ")}</span> lease
          </p>
        </div>
        <div className={workspace.actions}>
          {liveLease && props.buildingNoticesAvailable && (
            <Link
              href={`${tenantHomePath}/building-notices/${encodeURIComponent(leaseId)}`}
              className="inline-flex min-h-11 w-fit items-center gap-1.5 rounded-sm text-sm font-semibold text-brand-700 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
            >
              <Megaphone size={16} aria-hidden="true" /> Building notices
            </Link>
          )}
          {liveLease && props.leaseMessagesAvailable && (
            <Link
              href={`${tenantHomePath}/messages/${encodeURIComponent(leaseId)}`}
              className="inline-flex min-h-11 w-fit items-center gap-1.5 rounded-sm text-sm font-semibold text-brand-700 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
            >
              <MessageSquare size={16} aria-hidden="true" /> Landlord messages
            </Link>
          )}
          {!showingRepairs && <RentUpdatesLink />}
          {!showingRepairs && <AddHomeLink />}
        </div>
      </header>

      {leaseOptions.length > 1 && (
        <div className="grid max-w-md gap-1.5">
          <label
            className="text-sm font-medium text-gray-800"
            htmlFor="tenant-lease"
          >
            Lease
          </label>
          <select
            id="tenant-lease"
            className="min-h-11 min-w-0 rounded-lg border border-gray-300 bg-white px-2 text-sm sm:px-3 sm:text-base"
            value={leaseId}
            onChange={(event) =>
              router.push(
                `/dashboard/rent?${new URLSearchParams({
                  lease: event.target.value,
                  ...(showingRepairs ? { tab: "repairs" } : {}),
                })}`,
              )
            }
          >
            {leaseOptions.map((option) => {
              const label = [
                option.unitNumber ? `Unit ${option.unitNumber}` : null,
                option.buildingLabel,
              ]
                .filter(Boolean)
                .join(" · ");
              return (
                <option key={option.id} value={option.id}>
                  {label || "Lease"} · {formatRentDate(option.startsOn)}
                </option>
              );
            })}
          </select>
        </div>
      )}

      {liveLease && !showingRepairs && (
        <section className="border-y border-[var(--workspace-line)] bg-[var(--workspace-soft)] px-4 py-5 sm:px-6" aria-labelledby="resident-monthly-rent">
          <h2 id="resident-monthly-rent" className="text-sm font-semibold text-[var(--workspace-muted)]">Rent this month</h2>
          <p className={`mt-1 break-words text-3xl font-bold tabular-nums ${owingTone}`}>
            {issuedBilling && !hasCurrentBill
              ? "No rent bill yet"
              : hasRentBalance
                ? formatAmount(summary.balance)
                : hasRentCharge
                  ? "Clear"
                  : "No rent due"}
          </p>
          {hasRentCharge && (!issuedBilling || hasCurrentBill) && (
            <p className="mt-0.5 text-sm text-gray-600">
              {hasRentBalance ? duePhrase(summary) : "Paid"}
            </p>
          )}
        </section>
      )}

      {tab === "pay" &&
        canReportRepair &&
        awaitingRepairResponse.length > 0 && (
          <AwaitingRepairs leaseId={leaseId} repairs={awaitingRepairResponse} />
        )}

      {!showingRepairs &&
        summary.daysUntilEnd !== null &&
        summary.daysUntilEnd >= 0 &&
        summary.daysUntilEnd <= 60 && (
          <p className="flex gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            <CalendarClock
              aria-hidden="true"
              className="w-4 h-4 shrink-0 mt-0.5"
            />
            Lease ends in {summary.daysUntilEnd} days.
            {noticePeriodMonths
              ? ` Notice period ${noticePeriodMonths} month${noticePeriodMonths === 1 ? "" : "s"}.`
              : ""}
          </p>
        )}

      {props.repairOnly && (
        <div className="flex flex-wrap items-center gap-x-3 rounded-lg border border-gray-200 bg-white px-4 py-2 text-sm text-gray-700">
          <p role="status">
            {canReportRepair
              ? "Rent details couldn’t load. You can still report and track repairs."
              : "Rent details couldn’t load. You can still track repairs."}
          </p>
          <button
            type="button"
            onClick={() => {
              setTab("repairs");
              router.refresh();
            }}
            className="min-h-11 font-semibold text-brand-700 hover:underline"
          >
            Reload rent details
          </button>
        </div>
      )}

      <div
        role="tablist"
        aria-label="My home"
        className={`${workspace.tabs} flex w-full min-w-0 overflow-x-auto border-b border-[var(--workspace-line)] sm:w-fit sm:max-w-full sm:gap-1`}
      >
        {visibleTabs.map((t, index) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            id={`tab-${t.id}`}
            aria-selected={tab === t.id}
            aria-controls={tab === t.id ? `panel-${t.id}` : undefined}
            tabIndex={tab === t.id ? 0 : -1}
            onClick={() => setTab(t.id)}
            onKeyDown={(event) => {
              const count = visibleTabs.length;
              const destinations: Record<string, number> = {
                ArrowLeft: (index + count - 1) % count,
                ArrowRight: (index + 1) % count,
                Home: 0,
                End: count - 1,
              };
              const next = visibleTabs[destinations[event.key]];
              if (!next) return;
              event.preventDefault();
              setTab(next.id);
              document.getElementById(`tab-${next.id}`)?.focus();
            }}
            className={`min-h-11 flex-auto whitespace-nowrap border-b-2 px-1 text-[13px] font-semibold sm:px-4 sm:text-sm ${
              tab === t.id
                ? "border-[var(--workspace-accent)] text-[var(--workspace-accent)]"
                : "border-transparent text-gray-600 hover:text-gray-900"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
        {/* ---------------- pay ---------------- */}
        {tab === "pay" && (
          <Link
            href={tenantUtilitiesPath}
            className="mb-2 mr-4 inline-flex min-h-11 w-fit items-center gap-2 rounded-sm text-sm font-semibold text-brand-700 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
          >
            <FileText aria-hidden="true" size={16} /> Utility bills
          </Link>
        )}
        {tab === "pay" && (
          <Link
            href={depositAmount > 0 ? leaseDepositHref : tenantDepositsPath}
            className="mb-2 mr-4 inline-flex min-h-11 w-fit items-center gap-2 rounded-sm text-sm font-semibold text-brand-700 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
          >
            <KeyRound aria-hidden="true" size={16} /> Security deposit
          </Link>
        )}
        {tab === "pay" && (issuedBilling || hasPlanProposal) && (
          <Link
            href={tenantRentPaymentPlansPath}
            className="mb-2 inline-flex min-h-11 w-fit items-center gap-2 rounded-sm text-sm font-semibold text-brand-700 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
          >
            <CalendarClock aria-hidden="true" size={16} />
            {hasPlanProposal ? "Review payment plan" : "Payment plans"}
          </Link>
        )}
        {tab === "pay" &&
          (issuedBilling || (liveLease && hasRentCharge) ? (
            <RentCheckout
              key={leaseId}
              leaseId={leaseId}
              defaultPhone={tenantPhone ?? ""}
              initialPeriod={billPeriod}
              onViewPayments={() => {
                setTab("payments");
                document.getElementById("tab-payments")?.focus();
              }}
            />
          ) : (
            <section className="space-y-1 rounded-xl border border-gray-200 bg-white p-4">
              <h2 className="text-base font-semibold text-gray-900">
                {closedLease
                  ? "This lease has ended"
                  : liveLease
                    ? "No payment needed this month"
                    : "Rent checkout isn’t open yet"}
              </h2>
              {closedLease && (
                <p className="text-sm text-gray-600">
                  Your previous payments are in Payment history.
                </p>
              )}
              {!liveLease && !closedLease && (
                <p className="text-sm text-gray-600">
                  You can pay here once your lease is active.
                </p>
              )}
            </section>
          ))}

        {/* ---------------- statement ---------------- */}
        {tab === "statement" && hasTaxInvoices && (
          <Link
            href={tenantRentEtimsPath}
            className="mb-2 inline-flex min-h-11 w-fit items-center gap-2 rounded-sm text-sm font-semibold text-brand-700 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
          >
            <FileText aria-hidden="true" size={16} /> Tax invoices
          </Link>
        )}
        {tab === "statement" && issuedBilling && (
          <IssuedRentStatement
            statement={statement}
            currency={currency}
            onViewBill={(period) => {
              setBillPeriod(period);
              setTab("pay");
              document.getElementById("tab-pay")?.focus();
            }}
          />
        )}
        {tab === "statement" && !issuedBilling && (
          <section className="bg-white rounded-xl border border-gray-200 overflow-hidden">
            {statement.lines.length === 0 ? (
              <p className="px-5 py-8 text-center text-sm text-gray-500">
                No rent recorded against this lease yet.
              </p>
            ) : (
              <>
                <p className="px-5 py-2.5 text-xs text-gray-500 bg-gray-50 border-b border-gray-200">
                  {statement.from} to {statement.to}. Starts at the first month
                  your landlord recorded rent.
                </p>
                {/* Phones: month and balance on one line, the detail
                    under it. The four column table clipped the balance. */}
                <ul className="divide-y divide-gray-100 sm:hidden">
                  {statement.lines.map((l) => (
                    <li key={l.key} className="px-4 py-3">
                      <div className="flex items-baseline justify-between gap-3">
                        <span className="text-sm text-gray-900">
                          {l.period}
                        </span>
                        <span
                          className={`text-sm font-medium ${
                            l.balance > 0
                              ? "text-amber-900"
                              : l.balance < 0
                                ? "text-teal-800"
                                : "text-gray-400"
                          }`}
                        >
                          {l.balance === 0
                            ? "Clear"
                            : l.balance > 0
                              ? formatAmount(l.balance)
                              : `(${formatAmount(-l.balance)})`}
                        </span>
                      </div>
                      <p className="mt-0.5 text-xs text-gray-500">
                        Rent {formatAmount(l.charged)} · Paid{" "}
                        {formatAmount(l.paid)}
                      </p>
                    </li>
                  ))}
                  <li className="px-4 py-3 bg-gray-50 flex items-baseline justify-between gap-3">
                    <span className="text-sm font-medium text-gray-900">
                      Total
                    </span>
                    <span
                      className={`text-sm font-medium ${
                        statement.closingBalance > 0
                          ? "text-amber-900"
                          : "text-teal-800"
                      }`}
                    >
                      {statement.closingBalance > 0
                        ? `${formatAmount(statement.closingBalance)} still to pay`
                        : statement.closingBalance < 0
                          ? `${formatAmount(-statement.closingBalance)} in rent credit`
                          : "Clear"}
                    </span>
                  </li>
                </ul>

                <table className="hidden w-full text-sm sm:table">
                  <caption className="sr-only">
                    Rent charged and paid each month, with a running balance
                  </caption>
                  <thead className="bg-gray-50 text-left text-gray-600">
                    <tr>
                      <th scope="col" className="px-5 py-2 font-medium">
                        Month
                      </th>
                      <th
                        scope="col"
                        className="px-5 py-2 font-medium text-right"
                      >
                        Rent
                      </th>
                      <th
                        scope="col"
                        className="px-5 py-2 font-medium text-right"
                      >
                        Paid
                      </th>
                      <th
                        scope="col"
                        className="px-5 py-2 font-medium text-right"
                      >
                        Balance
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {statement.lines.map((l) => (
                      <tr key={l.key}>
                        <td className="px-5 py-2.5 text-gray-700">
                          {l.period}
                        </td>
                        <td className="px-5 py-2.5 text-right text-gray-600">
                          {formatAmount(l.charged)}
                        </td>
                        <td className="px-5 py-2.5 text-right text-gray-900">
                          {formatAmount(l.paid)}
                        </td>
                        <td
                          className={`px-5 py-2.5 text-right font-medium ${l.balance > 0 ? "text-amber-900" : l.balance < 0 ? "text-teal-800" : "text-gray-400"}`}
                        >
                          {l.balance === 0
                            ? "-"
                            : l.balance > 0
                              ? formatAmount(l.balance)
                              : `(${formatAmount(-l.balance)})`}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="bg-gray-50 font-medium text-gray-900">
                    <tr>
                      <td className="px-5 py-2.5">Total</td>
                      <td className="px-5 py-2.5 text-right">
                        {formatAmount(statement.totalCharged)}
                      </td>
                      <td className="px-5 py-2.5 text-right">
                        {formatAmount(statement.totalPaid)}
                      </td>
                      <td
                        className={`px-5 py-2.5 text-right ${statement.closingBalance > 0 ? "text-amber-900" : "text-teal-800"}`}
                      >
                        {statement.closingBalance > 0
                          ? `${formatAmount(statement.closingBalance)} still to pay`
                          : statement.closingBalance < 0
                            ? `${formatAmount(-statement.closingBalance)} in rent credit`
                            : "Clear"}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </>
            )}

            {statement.unallocated.length > 0 && (
              <div className="px-5 py-4 border-t border-gray-200 bg-amber-50">
                <p className="text-sm font-medium text-amber-900">
                  {formatAmount(statement.unallocatedTotal)} received, not yet
                  put against a month
                </p>
                <ul className="mt-1 space-y-0.5">
                  {statement.unallocated.map((u) => (
                    <li key={u.id} className="text-xs text-amber-900">
                      {u.date} · {formatAmount(u.amount)}
                      {u.reference && (
                        <span className="font-mono"> · {u.reference}</span>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>
        )}

        {/* ---------------- payments ---------------- */}
        {tab === "payments" && (
          <section className="bg-white rounded-xl border border-gray-200 overflow-hidden">
            <h2 className="px-4 pt-4 text-base font-semibold text-gray-900 sm:px-5">
              Payment history
            </h2>
            {payments.length === 0 ? (
              <p className="px-4 pb-5 pt-2 text-sm text-gray-600 sm:px-5">
                No payments recorded for this lease yet.
              </p>
            ) : (
              <>
                {/* Phones: one card per payment. A five column table at
                    360px clipped the Code column and pushed Amount, the
                    number people come here for, off the screen entirely. */}
                <ul className="divide-y divide-gray-100 sm:hidden">
                  {payments.map((p) => (
                    <li key={p.id} className="px-4 py-3">
                      <div className="flex items-baseline justify-between gap-3">
                        <span className="text-sm font-medium text-gray-900">
                          {formatRentAmount(p.amount, p.currency ?? currency)}
                        </span>
                        <span className="text-xs text-gray-500">
                          {p.date ? (
                            <time dateTime={p.date}>
                              {formatRentDate(p.date)}
                            </time>
                          ) : (
                            ""
                          )}
                        </span>
                      </div>
                      {/* capitalize only on the type. On the whole line it
                          also capitalised "for", giving "Rent For 2026-11". */}
                      <p className="mt-0.5 text-xs text-gray-600">
                        <span className="capitalize">
                          {p.type.replace(/_/g, " ")}
                        </span>
                        {p.period ? ` for ${formatRentMonth(p.period)}` : ""}
                        {p.status !== "confirmed" ? ` (${p.status})` : ""}
                      </p>
                      {(p.receipt || p.reference) && (
                        <p className="mt-1 break-all text-xs text-gray-600">
                          {p.receipt ? "Receipt" : "Reference"}{" "}
                          <PaymentReference payment={p} />
                        </p>
                      )}
                    </li>
                  ))}
                </ul>

                <table className="hidden w-full text-sm sm:table">
                  <caption className="sr-only">
                    Payments recorded for this lease
                  </caption>
                  <thead className="bg-gray-50 text-left text-gray-600">
                    <tr>
                      <th scope="col" className="px-5 py-2 font-medium">
                        Date
                      </th>
                      <th scope="col" className="px-5 py-2 font-medium">
                        For
                      </th>
                      <th scope="col" className="px-5 py-2 font-medium">
                        Month
                      </th>
                      <th scope="col" className="px-5 py-2 font-medium">
                        Receipt or reference
                      </th>
                      <th
                        scope="col"
                        className="px-5 py-2 font-medium text-right"
                      >
                        Amount
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {payments.map((p) => (
                      <tr key={p.id}>
                        <td className="px-5 py-2.5 text-gray-700">
                          {p.date ? (
                            <time dateTime={p.date}>
                              {formatRentDate(p.date)}
                            </time>
                          ) : (
                            "—"
                          )}
                        </td>
                        <td className="px-5 py-2.5 text-gray-700 capitalize">
                          {p.type.replace(/_/g, " ")}
                          {p.status !== "confirmed" && (
                            <span className="ml-2 px-2 py-0.5 rounded-full text-xs bg-amber-50 text-amber-800 border border-amber-200">
                              {p.status}
                            </span>
                          )}
                        </td>
                        <td className="px-5 py-2.5 text-gray-500">
                          {p.period ? formatRentMonth(p.period) : "—"}
                        </td>
                        <td className="px-5 py-2.5 text-gray-500 font-mono text-xs">
                          <PaymentReference payment={p} />
                        </td>
                        <td className="px-5 py-2.5 text-right text-gray-900">
                          {formatRentAmount(p.amount, p.currency ?? currency)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            )}
            <p className="border-t border-gray-100 px-4 py-3 text-sm text-gray-600 sm:px-5">
              If a recent payment is missing, keep your receipt and check its
              status in Pay.
            </p>
          </section>
        )}

        {/* ---------------- lease ---------------- */}
        {tab === "lease" && (
          <section className="bg-white rounded-xl border border-gray-200 p-5">
            <dl>
              <Row k="Unit" v={unitNumber ?? "-"} />
              <Row k="Building" v={buildingName ?? "-"} />
              <Row k="Area" v={area ?? "-"} />
              <Row k="Rent" v={formatAmount(monthlyRent)} />
              <Row k="Due day" v={rentDueDay ? `Day ${rentDueDay}` : "-"} />
              <Row k="Grace" v={`${gracePeriodDays} days`} />
              <Row k="Started" v={leaseStart} />
              <Row k="Ends" v={leaseEnd ?? "Open"} />
              <Row
                k="Notice"
                v={
                  noticePeriodMonths
                    ? `${noticePeriodMonths} month${noticePeriodMonths === 1 ? "" : "s"}`
                    : "-"
                }
              />
              <Row
                k="Agreed deposit"
                v={
                  depositAmount > 0 ? (
                    <Link
                      href={leaseDepositHref}
                      className="font-semibold text-brand-700 underline underline-offset-4"
                    >
                      {formatAmount(depositAmount)}
                    </Link>
                  ) : (
                    "None"
                  )
                }
              />
              <Row
                k="Paid to date"
                v={formatAmount(summary.lifetimeRentPaid)}
              />
              <Row
                k="Agreement"
                v={
                  leaseDocumentUrl ? (
                    <a
                      href={leaseDocumentUrl}
                      target={
                        leaseDocumentUrl.startsWith("/") ? undefined : "_blank"
                      }
                      rel={
                        leaseDocumentUrl.startsWith("/")
                          ? undefined
                          : "noopener noreferrer"
                      }
                      className={`${repairLinkClass} gap-1`}
                    >
                      <FileText aria-hidden="true" className="w-3.5 h-3.5" />
                      {leaseDocumentUrl.startsWith("/")
                        ? "Download PDF"
                        : "Open agreement"}
                    </a>
                  ) : (
                    "Not uploaded"
                  )
                }
              />
            </dl>
            {residentContact && (
              <section
                aria-labelledby="resident-contact-heading"
                className="mt-4 rounded-lg border border-gray-200 bg-gray-50 px-4 pt-3 pb-1"
              >
                <h2
                  id="resident-contact-heading"
                  className="text-sm font-semibold text-gray-900"
                >
                  Landlord contact
                </h2>
                <p className="mt-1 break-words text-sm text-gray-700">
                  {residentContact.name}
                </p>
                <a
                  className={`${repairLinkClass} text-sm`}
                  href={`tel:${residentContact.phone}`}
                >
                  Call {residentContact.phone}
                </a>
              </section>
            )}
            {accessInstructions && (
              <div className="mt-4 rounded-lg bg-gray-50 border border-gray-200 px-4 py-3">
                <p className="flex items-center gap-1.5 text-xs uppercase tracking-wide text-gray-500">
                  <Home aria-hidden="true" className="w-3.5 h-3.5" />
                  Access
                </p>
                <p className="mt-1 text-sm text-gray-700">
                  {accessInstructions}
                </p>
              </div>
            )}
          </section>
        )}

        {/* ---------------- repairs ---------------- */}
        {showingRepairs && (
          <section className="bg-white rounded-xl border border-gray-200 overflow-hidden">
            {canReportRepair ? (
              <RepairForm
                key={leaseId}
                leaseId={leaseId}
                home={
                  [unitNumber ? `Unit ${unitNumber}` : null, buildingName]
                    .filter(Boolean)
                    .join(" · ") || "this home"
                }
                residentContact={residentContact}
                onOpen={() => setTab("repairs")}
                onDone={() => router.refresh()}
              />
            ) : (
              <p className="border-b border-gray-200 px-5 py-4 text-sm text-gray-700">
                Contact your landlord to report a new repair for this home.
              </p>
            )}
            <h2
              id="repair-history-heading"
              ref={historyHeading}
              tabIndex={-1}
              className="scroll-mt-28 px-5 pt-4 text-base font-semibold text-gray-900"
            >
              {repairHistory?.page ? "Older repairs" : "Repair history"}
            </h2>
            {props.repairReadFailed && (
              <div className="px-5 py-3 text-sm text-gray-700">
                <p role="alert">We couldn’t load all your repairs.</p>
                <button
                  type="button"
                  onClick={() => router.refresh()}
                  className="min-h-11 font-semibold text-brand-700 hover:underline"
                >
                  Try again
                </button>
              </div>
            )}
            {props.requestedRepairUnavailable && (
              <p className="px-5 py-3 text-sm text-gray-700" role="status">
                That repair is unavailable for this home.
              </p>
            )}
            {maintenance.length === 0 && !props.repairReadFailed ? (
              <p className="px-5 py-8 text-center text-sm text-gray-500">
                {repairHistory?.page
                  ? "No older repairs on this page."
                  : "No repair requests."}
              </p>
            ) : (
              <ul className="divide-y divide-gray-100">
                {maintenance.map((m) => {
                  const status = m.status ?? "open";
                  const highlighted = props.highlightedRepairId === m.id;
                  const visitDate = OPEN_MAINTENANCE_STATUSES.includes(status)
                    ? m.scheduledDate
                    : null;
                  const completionDate =
                    status === "completed" || status === "closed"
                      ? m.completedAt
                      : null;
                  const canRespondToCompletion =
                    canReportRepair &&
                    canRespondToRepairCompletionDate(
                      m.status,
                      completionDate,
                      leaseStart,
                      leaseEnd,
                      today,
                    );
                  return (
                    <li
                      key={m.id}
                      id={`repair-${m.id}`}
                      ref={highlighted ? highlightedRepair : undefined}
                      tabIndex={highlighted ? -1 : undefined}
                      className={`scroll-mt-28 px-5 py-4 ${highlighted ? "border-l-2 border-l-brand-600" : ""}`}
                    >
                      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                        <p className="min-w-0 break-words text-sm font-semibold text-gray-900">
                          {m.title ?? "Repair"}
                        </p>
                        <span className="rounded-full border border-gray-300 px-2 py-0.5 text-xs text-gray-700">
                          {labelFor(maintenanceStatusLabels, status)}
                        </span>
                      </div>
                      <p className="mt-1 text-xs capitalize text-gray-600">
                        {[
                          m.category?.replace(/_/g, " "),
                          m.urgency,
                          m.reportedAt ? formatRentDate(m.reportedAt) : null,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                      {m.description?.trim() && (
                        <details className="mt-1 text-sm">
                          <summary className="min-h-11 w-fit cursor-pointer rounded-sm py-3 font-semibold text-brand-700 underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700">
                            Reported details
                            <span className="sr-only">
                              {" "}
                              for {m.title ?? "repair"}
                            </span>
                          </summary>
                          <p className="whitespace-pre-wrap break-words text-gray-700 [overflow-wrap:anywhere]">
                            {m.description}
                          </p>
                        </details>
                      )}
                      {visitDate && (
                        <RepairVisit
                          key={m.visit?.version}
                          requestId={m.id}
                          leaseId={leaseId}
                          date={visitDate}
                          slot={m.scheduledTimeSlot}
                          visit={m.visit}
                          canRespond={
                            canReportRepair &&
                            canRespondOnRepairVisitDate(
                              visitDate,
                              status,
                              leaseEnd,
                              today,
                            )
                          }
                        />
                      )}
                      {completionDate && (
                        <p className="mt-2 text-sm text-gray-800">
                          Completed{" "}
                          <time dateTime={completionDate}>
                            {formatRentDate(completionDate)}
                          </time>
                        </p>
                      )}
                      {m.completion &&
                        (canRespondToCompletion || m.completion.response) && (
                          <RepairCompletion
                            key={m.completion.version}
                            requestId={m.id}
                            leaseId={leaseId}
                            completion={m.completion}
                            canRespond={canRespondToCompletion}
                            alreadyClosed={status === "closed"}
                          />
                        )}
                      {m.supportsPhotos === true && (
                        <div className="mt-3">
                          <RepairPhotos
                            requestId={m.id}
                            initiallyOpen={highlighted}
                            allowChanges
                          />
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
            {repairHistory && (
              <nav
                aria-label="Repair history pages"
                className="flex flex-wrap gap-x-5 border-t border-gray-100 px-5 text-sm"
              >
                {repairHistory.previousHref && (
                  <Link
                    className={repairLinkClass}
                    href={repairHistory.previousHref}
                  >
                    {repairHistory.page === 1
                      ? "Latest repairs"
                      : "Newer repairs"}
                  </Link>
                )}
                {repairHistory.nextHref && (
                  <Link
                    className={repairLinkClass}
                    href={repairHistory.nextHref}
                  >
                    Older repairs
                  </Link>
                )}
              </nav>
            )}
            <p className="px-5 py-3 border-t border-gray-100 flex items-start gap-2 text-xs text-gray-500">
              <Wrench
                aria-hidden="true"
                className="w-3.5 h-3.5 shrink-0 mt-0.5"
              />
              Your landlord can see requests you send here. They may also
              receive an email.
            </p>
          </section>
        )}
      </div>

      <p className="text-xs text-gray-600">As of {formatRentDate(today)}</p>
    </Shell>
  );
}
