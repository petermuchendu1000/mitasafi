const timeZone = "Africa/Nairobi";

const dateInputFormat = new Intl.DateTimeFormat("sv-SE", {
  timeZone,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const timeInputFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone,
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

const visitDateFormat = new Intl.DateTimeFormat("en-KE", {
  timeZone,
  weekday: "short",
  day: "numeric",
  month: "short",
  year: "numeric",
});

const visitTimeFormat = new Intl.DateTimeFormat("en-KE", {
  timeZone,
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});

export function getVisitFields(instant: Date) {
  return {
    date: dateInputFormat.format(instant),
    time: timeInputFormat.format(instant),
  };
}

export function parseVisitTime(date: string, time: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) {
    return null;
  }

  // The form takes Kenyan wall-clock time regardless of the browser's zone.
  const instant = new Date(`${date}T${time}:00+03:00`);
  if (!Number.isFinite(instant.getTime())) return null;
  const fields = getVisitFields(instant);
  return fields.date === date && fields.time === time ? instant : null;
}

export function formatVisitDate(instant: Date) {
  return visitDateFormat.format(instant);
}

export function formatVisitTime(instant: Date) {
  return visitTimeFormat.format(instant);
}

export function formatVisitDateTime(iso: string | null | undefined) {
  if (!iso) return null;
  const instant = new Date(iso);
  if (!Number.isFinite(instant.getTime())) return null;
  return `${formatVisitDate(instant)}, ${formatVisitTime(instant)} EAT`;
}
