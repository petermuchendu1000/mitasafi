import { getVisitFields, parseVisitTime } from "@/lib/booking-time";
import {
  DAY_NAMES,
  type ProviderWorkingHours,
  type WorkingHoursFormData,
} from "@/types/provider-profile";

const dayCodes = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

export interface WeeklyInterval {
  id: string;
  provider_id: string;
  available_from: string;
  available_to: string;
  recurrence_rule: string | null;
}

export function readWeeklyHours(
  intervals: WeeklyInterval[],
): ProviderWorkingHours[] {
  return intervals.flatMap((interval) => {
    const code = /^FREQ=WEEKLY;BYDAY=(SU|MO|TU|WE|TH|FR|SA)$/.exec(
      interval.recurrence_rule ?? "",
    )?.[1];
    if (!code) return [];
    const start = new Date(interval.available_from);
    const end = new Date(interval.available_to);
    if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()))
      return [];

    return [
      {
        id: interval.id,
        provider_id: interval.provider_id,
        day_of_week: dayCodes.indexOf(code),
        is_available: true,
        start_time: getVisitFields(start).time,
        end_time: getVisitFields(end).time,
        break_start: null,
        break_end: null,
      },
    ];
  });
}

export function buildWeeklyHours(
  schedule: WorkingHoursFormData["schedule"],
  now = new Date(),
) {
  const today = new Date(`${getVisitFields(now).date}T00:00:00Z`);
  const intervals = [];
  const seen = new Set<number>();

  for (const day of schedule) {
    const weekday = day.day_of_week;
    if (!Number.isInteger(weekday) || !dayCodes[weekday] || seen.has(weekday)) {
      throw new Error("Choose each day of the week only once.");
    }
    seen.add(weekday);
    if (!day.is_available) continue;

    const target = new Date(today);
    target.setUTCDate(
      today.getUTCDate() + ((weekday - today.getUTCDay() + 7) % 7),
    );
    const date = target.toISOString().slice(0, 10);
    const start = parseVisitTime(date, day.start_time);
    const end = parseVisitTime(date, day.end_time);
    if (!start || !end || end <= start) {
      throw new Error(
        `Choose a closing time after the opening time for ${DAY_NAMES[weekday]}.`,
      );
    }

    intervals.push({
      available_from: start.toISOString(),
      available_to: end.toISOString(),
      recurrence_rule: `FREQ=WEEKLY;BYDAY=${dayCodes[weekday]}`,
    });
  }

  if (intervals.length === 0) throw new Error("Choose at least one open day.");
  return intervals;
}
