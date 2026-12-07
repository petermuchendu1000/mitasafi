export interface RentBillSnapshot {
  id: string;
  periodStart: string;
  dueOn: string;
  graceEndsOn: string;
  amount: number;
  currency: string;
}

export function rentBillSnapshot(row: {
  id: string;
  period_start: string;
  due_on: string;
  grace_ends_on: string;
  amount: number | string;
  currency: string;
}): RentBillSnapshot {
  const amount = Number(row.amount);
  if (!Number.isFinite(amount) || amount <= 0)
    throw new Error("Invalid rent bill amount");
  return {
    id: row.id,
    periodStart: row.period_start,
    dueOn: row.due_on,
    graceEndsOn: row.grace_ends_on,
    amount,
    currency: row.currency,
  };
}
