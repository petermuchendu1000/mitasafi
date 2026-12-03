"use client";

import { useRef, useState, useTransition } from "react";
import type { FormEvent } from "react";
import { ChevronDown } from "lucide-react";
import { formatVisitTime, parseVisitTime } from "@/lib/booking-time";
import {
  DAY_NAMES,
  RESPONSE_TIME_OPTIONS,
  type DayOfWeek,
  type ProviderWorkingHours,
  type WorkingHoursFormData,
} from "@/types/provider-profile";
import { updateWorkingHours } from "../profile/actions";
import styles from "./availability.module.css";

const weekdays: DayOfWeek[] = [1, 2, 3, 4, 5, 6, 0];
const presets = [
  { key: "weekdays", label: "Mon–Fri", detail: "8 am to 6 pm" },
  { key: "extended", label: "Mon–Sat", detail: "7 am to 7 pm" },
  { key: "all", label: "Every day", detail: "Shorter weekend hours" },
] as const;

type DaySchedule = WorkingHoursFormData["schedule"][number];

function timeLabel(value: string) {
  const time = parseVisitTime("2026-01-01", value);
  return time ? formatVisitTime(time).replace(":00", "") : "";
}

export function AvailabilityClient({
  initialHours,
  initialEmergency,
  initialResponseTime,
}: {
  initialHours: ProviderWorkingHours[];
  initialEmergency: {
    available: boolean;
    surchargeType: string | null;
    surchargeAmount: number | null;
  };
  initialResponseTime: string | null;
}) {
  const [pending, startTransition] = useTransition();
  const [editingDay, setEditingDay] = useState<DayOfWeek | null>(null);
  const [schedule, setSchedule] = useState<DaySchedule[]>(() =>
    weekdays.map((day) => {
      const stored = initialHours.find((entry) => entry.day_of_week === day);
      return {
        day_of_week: day,
        is_available: stored?.is_available ?? false,
        start_time: stored?.start_time?.slice(0, 5) || "08:00",
        end_time: stored?.end_time?.slice(0, 5) || "18:00",
      };
    }),
  );
  const [emergency, setEmergency] = useState(initialEmergency.available);
  const [surchargeType, setSurchargeType] = useState<"fixed" | "percent">(
    initialEmergency.surchargeType === "fixed" ? "fixed" : "percent",
  );
  const [amount, setAmount] = useState(
    String(initialEmergency.surchargeAmount ?? 0),
  );
  const [responseTime, setResponseTime] = useState(initialResponseTime ?? "");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState<{ message: string; field?: string }>();
  const errorRef = useRef<HTMLParagraphElement>(null);
  const saving = useRef(false);
  const openDays = schedule.filter((day) => day.is_available).length;

  function clearFeedback() {
    setError(undefined);
    setNotice("");
  }

  function updateDay(day: DayOfWeek, patch: Partial<DaySchedule>) {
    setSchedule((previous) =>
      previous.map((item) =>
        item.day_of_week === day ? { ...item, ...patch } : item,
      ),
    );
    clearFeedback();
  }

  function applyPreset(key: (typeof presets)[number]["key"]) {
    setSchedule((previous) =>
      previous.map((day) => {
        const weekend = day.day_of_week === 0 || day.day_of_week === 6;
        return {
          ...day,
          is_available:
            key === "all" ||
            !weekend ||
            (key === "extended" && day.day_of_week === 6),
          start_time:
            key === "extended"
              ? "07:00"
              : key === "all" && weekend
                ? "09:00"
                : "08:00",
          end_time:
            key === "extended"
              ? "19:00"
              : key === "all" && weekend
                ? "15:00"
                : "18:00",
        };
      }),
    );
    setEditingDay(null);
    setError(undefined);
    setNotice("Preset applied. Save to keep these hours.");
  }

  function showError(message: string, field?: string) {
    setError({ message, field });
    setNotice("");
    requestAnimationFrame(() => {
      if (field) document.getElementById(field)?.focus();
      else errorRef.current?.focus();
    });
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving.current) return;
    if (!openDays) {
      setEditingDay(1);
      showError("Choose at least one open day.", "availability-open-1");
      return;
    }

    const invalid = schedule.find(
      (day) =>
        day.is_available &&
        (!day.start_time || !day.end_time || day.end_time <= day.start_time),
    );
    if (invalid) {
      setEditingDay(invalid.day_of_week);
      const field = invalid.start_time ? "end" : "start";
      showError(
        `Choose opening and closing times for ${DAY_NAMES[invalid.day_of_week]}. Closing time must be later.`,
        `availability-${field}-${invalid.day_of_week}`,
      );
      return;
    }

    const surcharge = Number(amount);
    const limit = surchargeType === "percent" ? 100 : 50000;
    if (
      emergency &&
      (!amount ||
        !Number.isFinite(surcharge) ||
        surcharge < 0 ||
        surcharge > limit ||
        Math.round(surcharge * 100) / 100 !== surcharge)
    ) {
      showError(
        `Enter a surcharge from 0 to ${limit.toLocaleString("en-KE")} with up to two decimal places.`,
        "availability-surcharge",
      );
      return;
    }

    clearFeedback();
    saving.current = true;
    startTransition(async () => {
      try {
        const result = await updateWorkingHours({
          schedule,
          emergency_available: emergency,
          emergency_surcharge_type: emergency ? surchargeType : undefined,
          emergency_surcharge_amount: emergency ? surcharge : undefined,
          response_time: responseTime,
        });
        if (result.success) setNotice("Availability saved.");
        else
          showError(
            result.error || "We couldn’t save your availability. Try again.",
          );
      } catch {
        showError("We couldn’t save your availability. Try again.");
      } finally {
        saving.current = false;
      }
    });
  }

  function errorProps(id: string) {
    return error?.field === id
      ? {
          "aria-invalid": true as const,
          "aria-describedby": "availability-error",
        }
      : {};
  }

  return (
    <form className={styles.form} onSubmit={handleSubmit} noValidate>
      <fieldset className={styles.fields} disabled={pending}>
        <section
          className={styles.section}
          aria-labelledby="working-hours-title"
        >
          <div className={styles.sectionHeading}>
            <h2 id="working-hours-title">Working hours</h2>
            <p>East Africa Time</p>
          </div>
          {initialHours.length === 0 && (
            <p className={styles.hint}>
              Choose the days and times you normally work.
            </p>
          )}

          <ul className={styles.days}>
            {schedule.map((day) => {
              const key = day.day_of_week;
              const name = DAY_NAMES[key];
              const editing = key === editingDay;
              const start = day.is_available ? timeLabel(day.start_time) : "";
              const end = day.is_available ? timeLabel(day.end_time) : "";
              return (
                <li key={key}>
                  <button
                    type="button"
                    className={styles.day}
                    aria-expanded={editing}
                    aria-controls={`availability-day-${key}`}
                    onClick={() => setEditingDay(editing ? null : key)}
                  >
                    <span>{name}</span>
                    <span className={styles.dayHours}>
                      {start && end
                        ? `${start} to ${end}`
                        : day.is_available
                          ? "Set hours"
                          : "Closed"}
                    </span>
                    <ChevronDown
                      size={17}
                      strokeWidth={1.7}
                      aria-hidden="true"
                    />
                  </button>
                  <div
                    id={`availability-day-${key}`}
                    className={styles.editor}
                    hidden={!editing}
                  >
                    <label className={styles.checkbox}>
                      <input
                        id={`availability-open-${key}`}
                        type="checkbox"
                        checked={day.is_available}
                        onChange={(event) =>
                          updateDay(key, { is_available: event.target.checked })
                        }
                        {...errorProps(`availability-open-${key}`)}
                      />
                      Open on {name}
                    </label>
                    {day.is_available && (
                      <div className={styles.inputs}>
                        <div className={styles.field}>
                          <label htmlFor={`availability-start-${key}`}>
                            Opens at
                          </label>
                          <input
                            id={`availability-start-${key}`}
                            type="time"
                            value={day.start_time}
                            onChange={(event) =>
                              updateDay(key, { start_time: event.target.value })
                            }
                            {...errorProps(`availability-start-${key}`)}
                          />
                        </div>
                        <div className={styles.field}>
                          <label htmlFor={`availability-end-${key}`}>
                            Closes at
                          </label>
                          <input
                            id={`availability-end-${key}`}
                            type="time"
                            value={day.end_time}
                            onChange={(event) =>
                              updateDay(key, { end_time: event.target.value })
                            }
                            {...errorProps(`availability-end-${key}`)}
                          />
                        </div>
                      </div>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>

          <details className={styles.presets}>
            <summary>
              Use a weekly preset{" "}
              <ChevronDown size={17} strokeWidth={1.7} aria-hidden="true" />
            </summary>
            <div>
              {presets.map(({ key, label, detail }) => (
                <button
                  type="button"
                  key={key}
                  onClick={() => applyPreset(key)}
                >
                  <strong>{label}</strong>
                  <span>{detail}</span>
                </button>
              ))}
            </div>
          </details>
        </section>

        <section
          className={styles.section}
          aria-labelledby="booking-preferences-title"
        >
          <h2 id="booking-preferences-title">Booking preferences</h2>
          <div className={styles.field}>
            <label htmlFor="availability-response">Usual response time</label>
            <select
              id="availability-response"
              value={responseTime}
              onChange={(event) => {
                setResponseTime(event.target.value);
                clearFeedback();
              }}
            >
              <option value="">Not set</option>
              {RESPONSE_TIME_OPTIONS.map(({ value, label }) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <label className={styles.checkbox}>
            <input
              type="checkbox"
              checked={emergency}
              onChange={(event) => {
                setEmergency(event.target.checked);
                clearFeedback();
              }}
            />
            Accept urgent requests
          </label>
          {emergency && (
            <div className={styles.inputs}>
              <div className={styles.field}>
                <label htmlFor="availability-surcharge-type">
                  Surcharge type
                </label>
                <select
                  id="availability-surcharge-type"
                  value={surchargeType}
                  onChange={(event) => {
                    setSurchargeType(
                      event.target.value === "fixed" ? "fixed" : "percent",
                    );
                    clearFeedback();
                  }}
                >
                  <option value="percent">Percentage</option>
                  <option value="fixed">Fixed amount</option>
                </select>
              </div>
              <div className={styles.field}>
                <label htmlFor="availability-surcharge">
                  Surcharge {surchargeType === "fixed" ? "(KES)" : "(%)"}
                </label>
                <input
                  id="availability-surcharge"
                  type="number"
                  inputMode="decimal"
                  min="0"
                  max={surchargeType === "fixed" ? 50000 : 100}
                  step="0.01"
                  value={amount}
                  onChange={(event) => {
                    setAmount(event.target.value);
                    clearFeedback();
                  }}
                  {...errorProps("availability-surcharge")}
                />
              </div>
            </div>
          )}
        </section>
      </fieldset>

      <div className={styles.footer}>
        {error && (
          <p
            className={styles.error}
            ref={errorRef}
            id="availability-error"
            tabIndex={-1}
            role="alert"
          >
            {error.message}
          </p>
        )}
        <p className={styles.notice} role="status">
          {notice}
        </p>
        <button
          type="submit"
          className={`action-primary ${styles.save}`}
          disabled={pending}
        >
          {pending ? "Saving availability…" : "Save availability"}
        </button>
      </div>
    </form>
  );
}
