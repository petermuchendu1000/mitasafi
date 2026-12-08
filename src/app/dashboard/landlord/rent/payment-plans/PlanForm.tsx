"use client";

import { useActionState, useRef, useState } from "react";
import { Plus, X } from "lucide-react";
import { formatRentAmount, formatRentMonth } from "../../../rent/rent-display";
import { addDays, civilFromISO, formatCivil } from "@/lib/landlord/rent-status";
import {
  rentInstallmentCents,
  type EligibleRentBill,
} from "@/lib/landlord/rent-payment-plans";
import { proposePlan, withdrawPlan } from "./actions";
import styles from "./payment-plans.module.css";

type DraftInstallment = { id: number; date: string; amount: string };

export function PlanForm({
  bills,
  today,
  initialBillId,
}: {
  bills: EligibleRentBill[];
  today: string;
  initialBillId?: string;
}) {
  const [state, submit, busy] = useActionState(proposePlan, {});
  const [billId, setBillId] = useState(initialBillId ?? "");
  const [draft, setDraft] = useState<DraftInstallment[]>([
    { id: 1, date: "", amount: "" },
    { id: 2, date: "", amount: "" },
  ]);
  const nextId = useRef(3);
  const bill = bills.find((item) => item.id === billId);
  const cents = draft.map(({ amount }) => rentInstallmentCents(amount));
  const total = cents.reduce<number>((sum, value) => sum + (value ?? 0), 0);
  const difference = Math.round((bill?.balance ?? 0) * 100) - total;
  const latest = formatCivil(addDays(civilFromISO(today)!, 365));
  const saved = Boolean(state.saved && state.saved === billId);
  const datesInOrder = draft.every(
    ({ date }, index) =>
      date &&
      date >= today &&
      date <= latest &&
      (index === 0 || draft[index - 1].date < date),
  );

  return (
    <form action={submit} className={styles.form}>
      <div className={styles.field}>
        <label htmlFor="payment-plan-bill">Rent bill</label>
        <select
          id="payment-plan-bill"
          name="billId"
          value={billId}
          onChange={(event) => setBillId(event.target.value)}
          required
          disabled={busy}
        >
          <option value="">Choose a bill</option>
          {bills.map((item) => (
            <option key={item.id} value={item.id}>
              {formatRentMonth(item.period)}
              {item.unit_label ? ` · Unit ${item.unit_label}` : ""}
            </option>
          ))}
        </select>
      </div>
      {bill && (
        <fieldset className={styles.schedule} disabled={busy || saved}>
          <legend>Installments</legend>
          {draft.map((row, index) => (
            <div key={row.id} className={styles.installment}>
              <div className={styles.installmentHeading}>
                <strong>Installment {index + 1}</strong>
                {draft.length > 2 && (
                  <button
                    type="button"
                    className={styles.remove}
                    aria-label={`Remove installment ${index + 1}`}
                    onClick={() =>
                      setDraft((values) =>
                        values.filter(({ id }) => id !== row.id),
                      )
                    }
                  >
                    <X size={16} aria-hidden="true" />
                  </button>
                )}
              </div>
              <div className={styles.fields}>
                <div className={styles.field}>
                  <label htmlFor={`plan-date-${row.id}`}>
                    Due date{" "}
                    <span className="sr-only">for installment {index + 1}</span>
                  </label>
                  <input
                    id={`plan-date-${row.id}`}
                    type="date"
                    name="dueOn"
                    min={today}
                    max={latest}
                    value={row.date}
                    required
                    onChange={(event) =>
                      setDraft((values) =>
                        values.map((item) =>
                          item.id === row.id
                            ? { ...item, date: event.target.value }
                            : item,
                        ),
                      )
                    }
                  />
                </div>
                <div className={styles.field}>
                  <label htmlFor={`plan-amount-${row.id}`}>
                    Amount (KES){" "}
                    <span className="sr-only">for installment {index + 1}</span>
                  </label>
                  <input
                    id={`plan-amount-${row.id}`}
                    inputMode="decimal"
                    name="amount"
                    value={row.amount}
                    required
                    onChange={(event) =>
                      setDraft((values) =>
                        values.map((item) =>
                          item.id === row.id
                            ? { ...item, amount: event.target.value }
                            : item,
                        ),
                      )
                    }
                  />
                </div>
              </div>
            </div>
          ))}
          {draft.length < 6 && (
            <button
              type="button"
              className={styles.textButton}
              onClick={() => {
                const id = nextId.current++;
                setDraft((values) => [...values, { id, date: "", amount: "" }]);
              }}
            >
              <Plus size={16} aria-hidden="true" /> Add installment
            </button>
          )}
          <dl className={styles.totals} aria-live="polite">
            <div>
              <dt>Bill balance</dt>
              <dd>{formatRentAmount(bill.balance)}</dd>
            </div>
            <div>
              <dt>Installment total</dt>
              <dd>{formatRentAmount(total / 100)}</dd>
            </div>
          </dl>
          <p className={styles.muted}>
            {difference > 0
              ? `Add ${formatRentAmount(difference / 100)} to match the bill.`
              : difference < 0
                ? `Reduce the total by ${formatRentAmount(-difference / 100)}.`
                : "Installments match the bill balance."}
          </p>
          {draft.every(({ date }) => date) && !datesInOrder && (
            <p className={styles.error}>
              Choose different dates in order, from earliest to latest.
            </p>
          )}
        </fieldset>
      )}
      {state.error && (
        <p role="alert" className={styles.error}>
          {state.error}
        </p>
      )}
      {state.saved && (
        <p role="status" className={styles.muted}>
          Proposal sent. The tenant can respond in My home.
        </p>
      )}
      {bill && (
        <button
          type="submit"
          className={styles.primary}
          disabled={
            busy ||
            saved ||
            difference !== 0 ||
            cents.some((value) => value === null) ||
            !datesInOrder
          }
        >
          {busy ? "Sending…" : "Send proposal"}
        </button>
      )}
    </form>
  );
}

export function WithdrawProposal({ id }: { id: string }) {
  const [state, submit, pending] = useActionState(
    withdrawPlan.bind(null, id),
    {},
  );
  if (state.saved)
    return (
      <p role="status" className={styles.muted}>
        Proposal withdrawn.
      </p>
    );
  return (
    <form action={submit}>
      <button type="submit" className={styles.textButton} disabled={pending}>
        {pending ? "Withdrawing…" : "Withdraw proposal"}
      </button>
      {state.error && (
        <p role="alert" className={styles.error}>
          {state.error}
        </p>
      )}
    </form>
  );
}
