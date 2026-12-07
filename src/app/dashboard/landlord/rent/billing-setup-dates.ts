import { civilFromISO, formatCivil } from "@/lib/landlord/rent-status";

const monthFormat = new Intl.DateTimeFormat("en-GB", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

export function rentBillingMonth(period: string) {
  return monthFormat.format(new Date(`${period}T00:00:00Z`));
}

export function rentBillingStartOptions(asOf: string) {
  const today = civilFromISO(asOf);
  if (!today || today.month < 1 || today.month > 12) return [];
  const current = formatCivil({ ...today, day: 1 });
  const next = formatCivil(
    today.month === 12
      ? { year: today.year + 1, month: 1, day: 1 }
      : { year: today.year, month: today.month + 1, day: 1 },
  );
  return [current, next];
}
