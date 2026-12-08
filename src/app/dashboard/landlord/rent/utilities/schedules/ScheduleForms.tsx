"use client";

import { useActionState } from "react";
import {
  utilityCategoryLabel,
  utilityInvoiceCategory,
  utilityPaymentMax,
} from "@/lib/landlord/utility-invoices";
import {
  saveUtilitySchedule,
  stopUtilitySchedule,
  type ScheduleAction,
} from "./actions";
import controls from "../../../../rent/utilities/utilities.module.css";
import styles from "./schedules.module.css";

const initial: ScheduleAction = {};

function Feedback({ state }: { state: ScheduleAction }) {
  return state.error ? (
    <p className={controls.alert} role="alert">
      {state.error}
    </p>
  ) : state.message ? (
    <p role="status">{state.message}</p>
  ) : null;
}

export function AddSchedule({
  leases,
  activeLease,
}: {
  leases: { id: string; unit_label: string }[];
  activeLease?: string;
}) {
  const [result, action, pending] = useActionState(
    saveUtilitySchedule,
    initial,
  );
  return (
    <form action={action} className={styles.form}>
      <div className={styles.inputs}>
        <label>
          Lease
          <select
            name="lease"
            defaultValue={activeLease ?? ""}
            required
            disabled={pending}
          >
            <option value="" disabled>
              Choose a lease
            </option>
            {leases.map((lease) => (
              <option key={lease.id} value={lease.id}>
                {lease.unit_label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Utility
          <select name="category" required disabled={pending}>
            {utilityInvoiceCategory.options.map((category) => (
              <option key={category} value={category}>
                {utilityCategoryLabel[category]}
              </option>
            ))}
          </select>
        </label>
        <label>
          Monthly amount (KES)
          <input
            name="amount"
            type="number"
            inputMode="decimal"
            min={1}
            max={utilityPaymentMax}
            step="0.01"
            required
            disabled={pending}
          />
        </label>
        <label>
          Day due
          <input
            name="due"
            type="number"
            inputMode="numeric"
            min={1}
            max={28}
            defaultValue={5}
            required
            disabled={pending}
          />
        </label>
      </div>
      <button type="submit" className={controls.primary} disabled={pending}>
        {pending ? "Saving…" : "Save monthly schedule"}
      </button>
      <Feedback state={result} />
    </form>
  );
}

export function StopSchedule({ id, label }: { id: string; label: string }) {
  const [result, action, pending] = useActionState(
    stopUtilitySchedule.bind(null, id),
    initial,
  );
  return (
    <form action={action}>
      <button
        type="submit"
        className={controls.link}
        disabled={pending || Boolean(result.message)}
        aria-label={`Stop monthly billing for ${label}`}
      >
        {pending ? "Stopping…" : "Stop monthly billing"}
      </button>
      <Feedback state={result} />
    </form>
  );
}
