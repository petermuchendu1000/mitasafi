export interface RentBillSnapshot {
  id: string;
  periodStart: string;
  dueOn: string;
  graceEndsOn: string;
  amount: number;
  currency: string;
  creditApplied?: number;
  cashPaid?: number;
}

export interface RentCreditBalance {
  currency: string;
  available: number;
  held?: number;
}

export function rentBillAmounts(rent: number, cash: number, appliedCredit = 0) {
  const cents = (amount: number) => Math.max(0, Math.round(amount * 100));
  const charged = cents(rent);
  const creditApplied = Math.min(charged, cents(appliedCredit));
  const paidTowardRent = Math.min(charged - creditApplied, cents(cash));
  return {
    paidTowardRent: paidTowardRent / 100,
    creditApplied: creditApplied / 100,
    remaining: (charged - paidTowardRent - creditApplied) / 100,
    overpayment: (cents(cash) - paidTowardRent) / 100,
  };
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
