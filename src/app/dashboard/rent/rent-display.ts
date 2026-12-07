const amountFormat = new Intl.NumberFormat("en-KE", {
  maximumFractionDigits: 2,
});

const monthFormat = new Intl.DateTimeFormat("en-KE", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

const dateFormat = new Intl.DateTimeFormat("en-KE", {
  dateStyle: "medium",
  timeZone: "Africa/Nairobi",
});

export function formatRentAmount(amount: number, currency = "KES"): string {
  return [currency, amountFormat.format(amount)].filter(Boolean).join(" ");
}

export function formatRentMonth(period: string): string {
  const month = new Date(`${period}-01T00:00:00Z`);
  return Number.isNaN(month.getTime()) ? period : monthFormat.format(month);
}

export function formatRentDate(date: string): string {
  const time = new Date(date);
  return Number.isNaN(time.getTime()) ? date : dateFormat.format(time);
}
