"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import type { z } from "zod";
import {
  landlordRentEtimsCreditNotesPath,
  rentEtimsCreditNoteKind,
  rentEtimsCreditNoteReason,
  rentEtimsCreditNoteReasonLabel,
} from "@/lib/landlord/rent-etims-credit-notes";
import { formatRentAmount } from "../../../../../rent/rent-display";
import listStyles from "../../tax-invoices.module.css";
import {
  cancelCreditNote,
  requestCreditNote,
  type CreditNoteActionState,
} from "./actions";
import styles from "./credit-notes.module.css";
import { creditNoteAmountCents } from "./request-amount";

type Kind = z.infer<typeof rentEtimsCreditNoteKind>;
type Reason = z.infer<typeof rentEtimsCreditNoteReason>;

const initial: CreditNoteActionState = {};
const kindLabel: Record<Kind, string> = {
  partial: "Partial credit note",
  full: "Full credit note",
};

export function CreditNoteForm({
  invoiceId,
  requestKey,
  remaining,
  canRequestPartial,
  canRequestFull,
  unavailableMessage,
}: {
  invoiceId: string;
  requestKey: string;
  remaining: number;
  canRequestPartial: boolean;
  canRequestFull: boolean;
  unavailableMessage: string;
}) {
  const [key] = useState(requestKey);
  const [kind, setKind] = useState<Kind>(
    canRequestPartial ? "partial" : "full",
  );
  const [reason, setReason] = useState<Reason | "">("");
  const [amount, setAmount] = useState("");
  const [preview, setPreview] = useState<{
    kind: Kind;
    reason: Reason;
    amount: string;
  } | null>(null);
  const [checked, setChecked] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [invalid, setInvalid] = useState("");
  const previewHeading = useRef<HTMLHeadingElement>(null);
  const [state, action, pending] = useActionState(
    requestCreditNote.bind(null, invoiceId),
    initial,
  );
  const canRequest = canRequestPartial || canRequestFull;
  const availableKind =
    kind === "partial" && !canRequestPartial
      ? "full"
      : kind === "full" && !canRequestFull
        ? "partial"
        : kind;

  useEffect(() => {
    if (preview) previewHeading.current?.focus();
  }, [preview]);

  function prepare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canRequest || !reason) return;
    const remainingCents = Math.round(remaining * 100);
    const cents =
      availableKind === "full" ? remainingCents : creditNoteAmountCents(amount);
    if (
      cents === null ||
      cents < 1 ||
      (availableKind === "partial" && cents >= remainingCents)
    ) {
      setInvalid(
        `Enter a positive amount below ${formatRentAmount(remaining)}, with up to two decimal places.`,
      );
      return;
    }
    setInvalid("");
    setChecked(false);
    setPreview({
      kind: availableKind,
      reason,
      amount: (cents / 100).toFixed(2),
    });
  }

  if (state.saved) {
    return (
      <>
        <p role="status">Credit note request saved.</p>
        <div className={styles.actions}>
          <a className={listStyles.link} href="#credit-note-history">
            View request status
          </a>
          {canRequest && (
            <a
              className={listStyles.link}
              href={landlordRentEtimsCreditNotesPath(invoiceId)}
            >
              Start another request
            </a>
          )}
        </div>
      </>
    );
  }

  if (preview) {
    return (
      <div className={styles.form}>
        <h3 ref={previewHeading} tabIndex={-1}>
          Confirm credit note request
        </h3>
        <dl className={styles.summary}>
          <div>
            <dt>{kindLabel[preview.kind]}</dt>
            <dd>{formatRentAmount(Number(preview.amount))}</dd>
          </div>
          <div>
            <dt>Reason</dt>
            <dd>{rentEtimsCreditNoteReasonLabel[preview.reason]}</dd>
          </div>
        </dl>
        {preview.kind === "partial" && (
          <p className={listStyles.muted}>
            You can request one partial credit note for this invoice.
          </p>
        )}
        {/* Keep confirmation stable when the action form resets after a response. */}
        <label className={styles.choice}>
          <input
            type="checkbox"
            checked={checked}
            disabled={pending || state.refresh}
            onChange={(event) => setChecked(event.target.checked)}
          />
          I understand that I can only cancel while the request is queued.
        </label>
        {state.error && (
          <p role="alert" className={styles.error}>
            {state.error}
          </p>
        )}
        <form
          action={action}
          className={styles.actions}
          onSubmit={() => setSubmitting(true)}
        >
          <input type="hidden" name="kind" value={preview.kind} />
          <input type="hidden" name="amount" value={preview.amount} />
          <input type="hidden" name="reason" value={preview.reason} />
          <input type="hidden" name="requestKey" value={key} />
          <input
            type="hidden"
            name="consent"
            value={checked ? "confirmed" : ""}
          />
          {state.refresh ? (
            <a
              className={listStyles.link}
              href={landlordRentEtimsCreditNotesPath(invoiceId)}
            >
              Reload invoice
            </a>
          ) : (
            <button
              type="submit"
              className={styles.primary}
              disabled={pending || !checked}
            >
              {pending
                ? "Submitting…"
                : state.error
                  ? "Retry credit note request"
                  : "Submit credit note request"}
            </button>
          )}
          {!submitting && (
            <button
              type="button"
              className={styles.secondary}
              onClick={() => setPreview(null)}
            >
              Edit request
            </button>
          )}
        </form>
      </div>
    );
  }

  if (!canRequest)
    return <p className={listStyles.muted}>{unavailableMessage}</p>;

  return (
    <form className={styles.form} onSubmit={prepare}>
      <fieldset className={styles.fieldset}>
        <legend>Correction amount</legend>
        {canRequestPartial && (
          <label className={styles.choice}>
            <input
              type="radio"
              name="correction"
              value="partial"
              checked={availableKind === "partial"}
              onChange={() => {
                setKind("partial");
                setInvalid("");
              }}
            />
            Partial amount
          </label>
        )}
        {canRequestFull && (
          <label className={styles.choice}>
            <input
              type="radio"
              name="correction"
              value="full"
              checked={availableKind === "full"}
              onChange={() => {
                setKind("full");
                setInvalid("");
              }}
            />
            Full remaining amount · {formatRentAmount(remaining)}
          </label>
        )}
      </fieldset>
      {availableKind === "partial" && (
        <label className={styles.field}>
          Amount (KES)
          <input
            type="text"
            inputMode="decimal"
            maxLength={13}
            required
            value={amount}
            aria-invalid={Boolean(invalid)}
            aria-describedby={invalid ? "correction-error" : undefined}
            onChange={(event) => {
              setAmount(event.target.value);
              setInvalid("");
            }}
          />
        </label>
      )}
      {invalid && (
        <p id="correction-error" role="alert" className={styles.error}>
          {invalid}
        </p>
      )}
      <label className={styles.field}>
        Reason
        <select
          required
          value={reason}
          onChange={(event) => {
            const parsed = rentEtimsCreditNoteReason.safeParse(
              event.target.value,
            );
            setReason(parsed.success ? parsed.data : "");
          }}
        >
          <option value="">Choose a reason</option>
          {Object.entries(rentEtimsCreditNoteReasonLabel).map(
            ([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ),
          )}
        </select>
      </label>
      <button type="submit" className={styles.primary}>
        Review request
      </button>
    </form>
  );
}

export function CancelCreditNote({
  invoiceId,
  noteId,
}: {
  invoiceId: string;
  noteId: string;
}) {
  const [state, action, pending] = useActionState(
    cancelCreditNote.bind(null, invoiceId, noteId),
    initial,
  );

  return (
    <form action={action} className={styles.cancel}>
      {state.error && (
        <p role="alert" className={styles.error}>
          {state.error}
        </p>
      )}
      {state.saved ? (
        <p role="status">Request cancelled.</p>
      ) : (
        <button type="submit" className={styles.secondary} disabled={pending}>
          {pending ? "Cancelling…" : "Cancel request"}
        </button>
      )}
    </form>
  );
}
