"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import type { z } from "zod";
import {
  utilityCategoryLabel,
  utilityInvoiceCategory,
  utilityMeasureLabel,
} from "@/lib/landlord/utility-invoices";
import {
  formatRentAmount,
  formatRentDate,
  formatRentMonth,
} from "../../../rent/rent-display";
import {
  canMeterUtility,
  utilityDates,
  utilityDraft,
  type UtilityTerms,
} from "./utility-draft";
import {
  issueUtilityInvoice,
  voidUtilityInvoice,
  type UtilityActionState,
} from "./utility-actions";
import styles from "./utilities.module.css";

type Category = z.infer<typeof utilityInvoiceCategory>;
type Mode = "fixed" | "metered";
type TermsFields = {
  amount: string;
  previous: string;
  current: string;
  rate: string;
};
type Preview = {
  lease: string;
  unit: string;
  category: Category;
  mode: Mode;
  period: string;
  dueOn: string;
  amount: number;
  terms: UtilityTerms;
  usage?: number;
};

const initial: UtilityActionState = {};
const amountHint =
  "Enter an amount from KES 1 to KES 10,000,000 with up to two decimal places.";
const consumption = new Intl.NumberFormat("en-KE", {
  maximumFractionDigits: 3,
});

export function IssueUtilityInvoiceForm({
  leases,
  selectedLease,
  initiallyOpen,
  month,
  lastDue,
  reloadHref,
}: {
  leases: { id: string; unit_label: string }[];
  selectedLease: string | null;
  initiallyOpen: boolean;
  month: string;
  lastDue: string;
  reloadHref: string;
}) {
  const [open, setOpen] = useState(initiallyOpen);
  const [lease, setLease] = useState(selectedLease ?? "");
  const [category, setCategory] = useState<Category | "">("");
  const [mode, setMode] = useState<Mode>("fixed");
  const [period, setPeriod] = useState(month);
  const [dueOn, setDueOn] = useState("");
  const [terms, setTerms] = useState<TermsFields>({
    amount: "",
    previous: "",
    current: "",
    rate: "",
  });
  const [problem, setProblem] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [state, issue, pending] = useActionState(issueUtilityInvoice, initial);
  const previewHeading = useRef<HTMLHeadingElement>(null);
  const selection = leases.find((item) => item.id === lease);
  const metered = category !== "" && canMeterUtility(category);
  const activeMode = metered ? mode : "fixed";

  useEffect(() => {
    if (preview) previewHeading.current?.focus();
  }, [preview]);

  function setCharge(name: keyof TermsFields, value: string) {
    setTerms((previous) => ({ ...previous, [name]: value }));
    setProblem("");
  }

  function prepare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selection || !category) {
      setProblem("Choose an active lease and a utility.");
      return;
    }
    const dates = utilityDates(period, dueOn, { month, lastDue });
    if (!dates) {
      setProblem(
        "Choose a billing month and a due date within the allowed range.",
      );
      return;
    }
    const draft = utilityDraft(category, activeMode, terms);
    if (!draft) {
      setProblem(
        activeMode === "metered"
          ? "Enter increasing readings and a rate that gives a charge from KES 1 to KES 10,000,000."
          : amountHint,
      );
      return;
    }
    setProblem("");
    setPreview({
      lease: selection.id,
      unit: selection.unit_label,
      category,
      mode: activeMode,
      ...dates,
      ...draft,
    });
  }

  return (
    <details
      className={styles.composer}
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>New utility invoice</summary>
      {state.saved ? (
        <div className={styles.form}>
          <p role="status">Utility invoice issued.</p>
          <div className={styles.actions}>
            <a className={styles.link} href="#utility-invoices">
              View invoices
            </a>
            <a className={styles.link} href={reloadHref}>
              Create another invoice
            </a>
          </div>
        </div>
      ) : preview ? (
        <form
          className={styles.form}
          action={issue}
          onSubmit={() => setSubmitting(true)}
        >
          <h3 ref={previewHeading} tabIndex={-1}>
            Confirm utility invoice
          </h3>
          <dl className={styles.details}>
            <div>
              <dt>Lease</dt>
              <dd>{preview.unit}</dd>
            </div>
            <div>
              <dt>Utility</dt>
              <dd>{utilityCategoryLabel[preview.category]}</dd>
            </div>
            <div>
              <dt>Billing month</dt>
              <dd>{formatRentMonth(preview.period)}</dd>
            </div>
            <div>
              <dt>Due date</dt>
              <dd>{formatRentDate(preview.dueOn)}</dd>
            </div>
          </dl>
          <p className={styles.charge}>{formatRentAmount(preview.amount)}</p>
          {"rate" in preview.terms && preview.usage !== undefined && (
            <p className={styles.muted}>
              {consumption.format(preview.usage)}{" "}
              {utilityMeasureLabel[preview.category]} ×{" "}
              {formatRentAmount(preview.terms.rate)} per{" "}
              {utilityMeasureLabel[preview.category]}
            </p>
          )}
          <input type="hidden" name="lease" value={preview.lease} />
          <input type="hidden" name="category" value={preview.category} />
          <input type="hidden" name="period" value={preview.period} />
          <input type="hidden" name="dueOn" value={preview.dueOn} />
          <input type="hidden" name="mode" value={preview.mode} />
          {Object.entries(preview.terms).map(([name, number]) => (
            <input
              key={name}
              type="hidden"
              name={name}
              value={String(number)}
            />
          ))}
          <p className={styles.muted}>
            The tenant will see this charge in Utility bills.
          </p>
          {state.error && (
            <p role="alert" className={styles.error}>
              {state.error}
            </p>
          )}
          <div className={styles.actions}>
            {state.reload ? (
              <a className={styles.link} href={reloadHref}>
                Reload invoices
              </a>
            ) : (
              <button
                type="submit"
                className={styles.primary}
                disabled={pending}
              >
                {pending
                  ? "Issuing…"
                  : state.error
                    ? "Retry issue"
                    : "Issue invoice"}
              </button>
            )}
            {!submitting && (
              <button
                type="button"
                className={styles.secondary}
                onClick={() => setPreview(null)}
              >
                Edit invoice
              </button>
            )}
          </div>
        </form>
      ) : (
        <form className={styles.form} onSubmit={prepare}>
          <div className={styles.fields}>
            <div className={styles.field}>
              <label htmlFor="utility-lease">Lease</label>
              <select
                id="utility-lease"
                required
                value={selection?.id ?? ""}
                onChange={(event) => setLease(event.target.value)}
              >
                <option value="">Choose a lease</option>
                {leases.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.unit_label}
                  </option>
                ))}
              </select>
            </div>
            <div className={styles.field}>
              <label htmlFor="utility-category">Utility</label>
              <select
                id="utility-category"
                required
                value={category}
                onChange={(event) => {
                  const value = utilityInvoiceCategory.safeParse(
                    event.target.value,
                  );
                  setCategory(value.success ? value.data : "");
                  setProblem("");
                }}
              >
                <option value="">Choose a utility</option>
                {Object.entries(utilityCategoryLabel).map(([value, label]) => (
                  <option value={value} key={value}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
            <div className={styles.field}>
              <label htmlFor="utility-period">Billing month</label>
              <input
                id="utility-period"
                type="month"
                min="2000-01"
                max={month}
                required
                value={period}
                onChange={(event) => setPeriod(event.target.value)}
              />
            </div>
            <div className={styles.field}>
              <label htmlFor="utility-due-on">Due date</label>
              <input
                id="utility-due-on"
                type="date"
                min={period ? `${period}-01` : undefined}
                max={lastDue}
                required
                value={dueOn}
                onChange={(event) => setDueOn(event.target.value)}
              />
            </div>
          </div>
          {metered && (
            <fieldset className={styles.choiceGroup}>
              <legend>Charge method</legend>
              <label className={styles.choice}>
                <input
                  type="radio"
                  name="charge-method"
                  checked={activeMode === "fixed"}
                  onChange={() => {
                    setMode("fixed");
                    setProblem("");
                  }}
                />{" "}
                Fixed amount
              </label>
              <label className={styles.choice}>
                <input
                  type="radio"
                  name="charge-method"
                  checked={activeMode === "metered"}
                  onChange={() => {
                    setMode("metered");
                    setProblem("");
                  }}
                />{" "}
                Meter readings
              </label>
            </fieldset>
          )}
          {activeMode === "metered" && category ? (
            <div className={styles.fields}>
              {(
                [
                  [
                    "previous",
                    `Previous reading (${utilityMeasureLabel[category]})`,
                  ],
                  [
                    "current",
                    `Current reading (${utilityMeasureLabel[category]})`,
                  ],
                  ["rate", `Rate (KES per ${utilityMeasureLabel[category]})`],
                ] as const
              ).map(([name, label]) => (
                <div key={name} className={styles.field}>
                  <label htmlFor={`utility-${name}`}>{label}</label>
                  <input
                    id={`utility-${name}`}
                    inputMode="decimal"
                    maxLength={12}
                    required
                    value={terms[name]}
                    onChange={(event) => setCharge(name, event.target.value)}
                  />
                </div>
              ))}
              <p className={`${styles.muted} ${styles.fullWidth}`}>
                Use the rate agreed for this lease.
              </p>
            </div>
          ) : (
            <div className={styles.field}>
              <label htmlFor="utility-amount">Amount (KES)</label>
              <input
                id="utility-amount"
                inputMode="decimal"
                maxLength={11}
                required
                value={terms.amount}
                onChange={(event) => setCharge("amount", event.target.value)}
              />
            </div>
          )}
          {problem && (
            <p role="alert" className={styles.error}>
              {problem}
            </p>
          )}
          <button type="submit" className={styles.primary}>
            Review invoice
          </button>
        </form>
      )}
    </details>
  );
}

export function VoidUtilityInvoiceForm({
  id,
  reloadHref,
}: {
  id: string;
  reloadHref: string;
}) {
  const [confirm, setConfirm] = useState(false);
  const prompt = useRef<HTMLParagraphElement>(null);
  const [state, submit, pending] = useActionState(
    voidUtilityInvoice.bind(null, id),
    initial,
  );
  useEffect(() => {
    if (confirm) prompt.current?.focus();
  }, [confirm]);
  if (state.saved) return <p role="status">Invoice cancelled.</p>;
  if (!confirm)
    return (
      <button
        className={styles.secondary}
        type="button"
        onClick={() => setConfirm(true)}
      >
        Cancel invoice
      </button>
    );
  return (
    <form action={submit} className={styles.cancel}>
      {state.error ? (
        <p role="alert" className={styles.error}>
          {state.error}
        </p>
      ) : (
        <p ref={prompt} tabIndex={-1} className={styles.muted}>
          Cancel this unpaid charge?
        </p>
      )}
      <div className={styles.actions}>
        {state.reload ? (
          <a className={styles.link} href={reloadHref}>
            Reload invoices
          </a>
        ) : (
          <>
            <button type="submit" className={styles.primary} disabled={pending}>
              {pending ? "Cancelling…" : "Confirm cancellation"}
            </button>
            <button
              type="button"
              className={styles.secondary}
              disabled={pending}
              onClick={() => setConfirm(false)}
            >
              Keep invoice
            </button>
          </>
        )}
      </div>
    </form>
  );
}
