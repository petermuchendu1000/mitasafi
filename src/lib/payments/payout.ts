export const minimumPayout = 100;
export const maximumPayout = 150_000;

const decimal = new Intl.NumberFormat("en-KE", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function formatPayoutAmount(amount: number) {
  return `KES ${decimal.format(amount)}`;
}

export function payoutAmountError(amount: number, balance = maximumPayout) {
  if (
    !Number.isFinite(amount) ||
    Math.abs(amount * 100 - Math.round(amount * 100)) > 1e-7
  ) {
    return "Enter an amount with up to two decimal places.";
  }
  if (amount < minimumPayout) return "Minimum payout is KES 100.";
  if (amount > Math.min(balance, maximumPayout)) {
    return `You can request up to ${formatPayoutAmount(Math.min(balance, maximumPayout))}.`;
  }
  return null;
}

export function payoutPhone(phone: string): string | null {
  const match = phone
    .trim()
    .replace(/[\s()-]/g, "")
    .match(/^(?:\+?254|0)?([17]\d{8})$/);
  return match ? `254${match[1]}` : null;
}

export function displayPayoutPhone(number: string) {
  return `+254 ${number.slice(3, 6)} ${number.slice(6, 9)} ${number.slice(9)}`;
}
