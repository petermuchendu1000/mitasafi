"use client";

import { useActionState, useState } from "react";
import {
  enableRentBilling,
  type RentBillingSetupState,
} from "./billing-actions";
import {
  rentBillingMonth,
  rentBillingStartOptions,
} from "./billing-setup-dates";
import styles from "./rent-overview.module.css";

const initial: RentBillingSetupState = {};

export function RentBillingSetup({
  asOf,
  startsOn,
}: {
  asOf: string;
  startsOn?: string | null;
}) {
  const [state, activate, pending] = useActionState(enableRentBilling, initial);
  const [current, next] = rentBillingStartOptions(asOf);
  const [selected, setSelected] = useState(next);
  const start = startsOn ?? state.startsOn;

  if (start) {
    const title =
      start > asOf ? "Automatic bills scheduled" : "Automatic bills are on";
    return (
      <section
        className={styles.billingStatus}
        aria-label="Automatic rent bills"
      >
        <strong>{title}</strong>
        <span>First billing month {rentBillingMonth(start)}</span>
      </section>
    );
  }
  if (!current || !next) return null;
  return (
    <section className={styles.panel} aria-labelledby="rent-billing-heading">
      <h2 id="rent-billing-heading">Automatic rent bills</h2>
      <p className={styles.muted}>
        MitaSafi will create a bill each month for each active lease. Tenants
        can find their bills in My home.
      </p>
      <form action={activate} className={styles.billingForm}>
        <div>
          <label htmlFor="rent-billing-month">First billing month</label>
          <select
            id="rent-billing-month"
            name="firstMonth"
            value={selected}
            onChange={(event) => setSelected(event.target.value)}
            aria-describedby="rent-billing-start-note"
          >
            <option value={current}>
              This month · {rentBillingMonth(current)}
            </option>
            <option value={next}>Next month · {rentBillingMonth(next)}</option>
          </select>
        </div>
        <button type="submit" disabled={pending}>
          {pending ? "Setting up…" : "Turn on billing"}
        </button>
      </form>
      <p className={styles.muted} id="rent-billing-start-note">
        {selected === current
          ? "Use this month if payments already received are in your rent records."
          : "Billing starts with the month you choose. Existing payment records stay in place."}
      </p>
      {state.error && (
        <p role="alert" className={styles.billingError}>
          {state.error}
        </p>
      )}
    </section>
  );
}
