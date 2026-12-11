"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { Plus, X } from "lucide-react";
import { formatLeaseDepositAmount } from "@/lib/landlord/lease-deposits";
import {
  moveOutCategoryLabel,
  moveOutDescriptionMaxLength,
  moveOutEvidence,
  moveOutEvidenceMaxLength,
  moveOutItem,
  moveOutMaxItems,
  moveOutNoteMaxLength,
  type MoveOutStatement,
} from "@/lib/landlord/lease-move-out";
import { postMoveOutDeductions, publishMoveOutStatement } from "./actions";
import styles from "./move-out.module.css";

type DraftItem = {
  id: number;
  category: keyof typeof moveOutCategoryLabel | "";
  description: string;
  amount: string;
  evidence: string;
};

const blank = {
  category: "",
  description: "",
  amount: "",
  evidence: "",
} as const;

function amountInCents(raw: string) {
  const value = raw.trim();
  return /^\d{1,8}(?:\.\d{1,2})?$/.test(value)
    ? Math.round(Number(value) * 100)
    : 0;
}

export function MoveOutForm({
  lease,
  draftScope,
  held,
  currency,
  previous,
}: {
  lease: string;
  draftScope: string;
  held: number;
  currency: string;
  previous: MoveOutStatement | null;
}) {
  const [items, setItems] = useState<DraftItem[]>(() =>
    (previous?.items ?? []).map((item, index) => ({
      id: index + 1,
      category: item.category,
      description: item.description,
      amount: String(item.amount),
      evidence: item.evidence_reference ?? "",
    })),
  );
  const [note, setNote] = useState(previous?.note ?? "");
  const [preview, setPreview] = useState(false);
  const [state, publish, pending] = useActionState(publishMoveOutStatement, {});
  const nextId = useRef(items.length + 1);
  const previewHeading = useRef<HTMLHeadingElement>(null);
  const editHeading = useRef<HTMLHeadingElement>(null);
  const focusEditor = useRef(false);
  useEffect(() => {
    if (preview) previewHeading.current?.focus();
    else if (focusEditor.current) {
      editHeading.current?.focus();
      focusEditor.current = false;
    }
  }, [preview]);

  const checked = items.map((item) =>
    moveOutItem.safeParse({
      category: item.category,
      description: item.description.trim(),
      amount: amountInCents(item.amount) / 100,
      evidence_reference: item.evidence.trim() || null,
    }),
  );
  const lineItems = checked.flatMap((item) =>
    item.success ? [item.data] : [],
  );
  const total = items.reduce(
    (sum, item) => sum + amountInCents(item.amount),
    0,
  );
  const remaining = Math.round(held * 100) - total;
  const valid =
    lineItems.length === items.length &&
    remaining >= 0 &&
    note.trim().length <= moveOutNoteMaxLength;

  function change(id: number, values: Partial<DraftItem>) {
    setItems((current) =>
      current.map((item) => (item.id === id ? { ...item, ...values } : item)),
    );
  }

  if (preview) {
    return (
      <section className={styles.panel} aria-labelledby="move-out-preview">
        <h2 id="move-out-preview" tabIndex={-1} ref={previewHeading}>
          Review before sharing
        </h2>
        <p className={styles.muted}>
          The tenant can agree or request changes in My home.
        </p>
        {lineItems.length ? (
          <ul className={styles.items}>
            {lineItems.map((item, index) => (
              <li className={styles.item} key={items[index].id}>
                <p>
                  <strong>{moveOutCategoryLabel[item.category]}</strong> ·{" "}
                  {formatLeaseDepositAmount(item.amount, currency)}
                </p>
                <p>{item.description}</p>
                {item.evidence_reference && (
                  <p className={styles.muted}>
                    Evidence reference {item.evidence_reference}
                  </p>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className={styles.muted}>No deductions.</p>
        )}
        {note.trim() && <p className={styles.longText}>{note.trim()}</p>}
        <MoveOutAmounts
          held={held}
          deductions={total / 100}
          remaining={remaining / 100}
          currency={currency}
        />
        <form action={publish} className={styles.controls}>
          <input
            type="hidden"
            name="statement"
            value={JSON.stringify({
              lease,
              draftScope,
              previous: previous?.id ?? "",
              held,
              items: lineItems,
              note,
            })}
          />
          <button
            type="submit"
            className={styles.primary}
            disabled={pending || state.success || !valid}
          >
            {pending
              ? "Sharing…"
              : previous
                ? "Share revised statement"
                : "Share with tenant"}
          </button>
          <button
            type="button"
            className={styles.link}
            disabled={pending || state.success}
            onClick={() => {
              focusEditor.current = true;
              setPreview(false);
            }}
          >
            Edit statement
          </button>
          {state.error && (
            <p role="alert" className={styles.error}>
              {state.error}
            </p>
          )}
          {state.success && (
            <p role="status">Statement shared with the tenant.</p>
          )}
        </form>
      </section>
    );
  }

  return (
    <section className={styles.panel} aria-labelledby="move-out-draft">
      <h2 id="move-out-draft" tabIndex={-1} ref={editHeading}>
        {previous ? "Revise statement" : "Prepare statement"}
      </h2>
      <p className={styles.muted}>
        Itemize any deductions or return the full deposit.
      </p>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (valid) setPreview(true);
        }}
        className={styles.editor}
      >
        {items.map((item, index) => (
          <fieldset className={styles.deduction} key={item.id}>
            <legend>Deduction {index + 1}</legend>
            <div className={styles.controls}>
              <button
                type="button"
                className={styles.link}
                aria-label={`Remove deduction ${index + 1}`}
                onClick={() =>
                  setItems((current) =>
                    current.filter((line) => line.id !== item.id),
                  )
                }
              >
                <X size={16} aria-hidden="true" /> Remove
              </button>
            </div>
            <div className={styles.fields}>
              <label>
                Category
                <span className="sr-only"> for deduction {index + 1}</span>
                <select
                  value={item.category}
                  required
                  onChange={(event) =>
                    change(item.id, {
                      category: event.target.value as DraftItem["category"],
                    })
                  }
                >
                  <option value="">Choose a category</option>
                  {Object.entries(moveOutCategoryLabel).map(
                    ([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ),
                  )}
                </select>
              </label>
              <label>
                Amount ({currency})
                <span className="sr-only"> for deduction {index + 1}</span>
                <input
                  inputMode="decimal"
                  value={item.amount}
                  maxLength={11}
                  required
                  onChange={(event) =>
                    change(item.id, { amount: event.target.value })
                  }
                />
              </label>
              <label className={styles.full}>
                Reason
                <span className="sr-only"> for deduction {index + 1}</span>
                <textarea
                  rows={2}
                  value={item.description}
                  maxLength={moveOutDescriptionMaxLength}
                  required
                  onChange={(event) =>
                    change(item.id, { description: event.target.value })
                  }
                />
              </label>
              <label className={styles.full}>
                Evidence reference (optional)
                <span className="sr-only"> for deduction {index + 1}</span>
                <input
                  value={item.evidence}
                  maxLength={moveOutEvidenceMaxLength}
                  placeholder="Inspection or receipt reference"
                  onChange={(event) =>
                    change(item.id, { evidence: event.target.value })
                  }
                />
              </label>
            </div>
            {item.amount.trim() && amountInCents(item.amount) < 1 && (
              <p className={styles.error}>
                Enter a positive amount with up to two decimal places.
              </p>
            )}
            {item.evidence.trim() &&
              !moveOutEvidence.safeParse(item.evidence.trim()).success && (
                <p className={styles.error}>
                  Enter a short record reference without a link.
                </p>
              )}
          </fieldset>
        ))}
        {items.length < moveOutMaxItems && (
          <button
            type="button"
            className={styles.link}
            onClick={() => {
              const id = nextId.current++;
              setItems((current) => [...current, { id, ...blank }]);
            }}
          >
            <Plus size={16} aria-hidden="true" /> Add deduction
          </button>
        )}
        <label className={styles.note}>
          Note to tenant (optional)
          <textarea
            rows={2}
            value={note}
            maxLength={moveOutNoteMaxLength}
            onChange={(event) => setNote(event.target.value)}
          />
        </label>
        <div aria-live="polite">
          <MoveOutAmounts
            held={held}
            deductions={total / 100}
            remaining={remaining < 0 ? null : remaining / 100}
            currency={currency}
          />
          {remaining < 0 && (
            <p className={styles.error}>Deductions exceed the deposit held.</p>
          )}
        </div>
        <button type="submit" className={styles.primary} disabled={!valid}>
          Review statement
        </button>
      </form>
    </section>
  );
}

export function RecordMoveOutDeductions({
  statement,
  amount,
  currency,
}: {
  statement: string;
  amount: number;
  currency: string;
}) {
  const [result, submit, pending] = useActionState(postMoveOutDeductions, {});
  return (
    <form action={submit} className={styles.editor}>
      <input type="hidden" name="statement" value={statement} />
      <p className={styles.muted}>
        Apply {formatLeaseDepositAmount(amount, currency)} in agreed deductions
        to the held deposit.
      </p>
      <button
        type="submit"
        className={styles.primary}
        disabled={pending || result.success}
      >
        {pending ? "Recording…" : "Record agreed deductions"}
      </button>
      {result.error && (
        <p role="alert" className={styles.error}>
          {result.error}
        </p>
      )}
      {result.success && <p role="status">Deductions recorded.</p>}
    </form>
  );
}

export function MoveOutAmounts({
  held,
  deductions,
  remaining,
  currency,
  refundLabel = "Proposed refund",
}: {
  held: number;
  deductions: number;
  remaining: number | null;
  currency: string;
  refundLabel?: string;
}) {
  return (
    <dl className={styles.totals}>
      <div>
        <dt>Deposit held</dt>
        <dd>{formatLeaseDepositAmount(held, currency)}</dd>
      </div>
      <div>
        <dt>Deductions</dt>
        <dd>{formatLeaseDepositAmount(deductions, currency)}</dd>
      </div>
      <div className={styles.net}>
        <dt>{refundLabel}</dt>
        <dd>
          {remaining === null
            ? "—"
            : formatLeaseDepositAmount(remaining, currency)}
        </dd>
      </div>
    </dl>
  );
}
