"use client";

import type { ReactNode } from "react";

export function Card({
  title,
  description,
  children,
}: {
  title?: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section className="bg-white rounded-xl border border-gray-200 p-5">
      {title && (
        <h2 className="text-base font-semibold text-gray-900">{title}</h2>
      )}
      {description && (
        <p className="mt-1 text-sm text-gray-500">{description}</p>
      )}
      <div className={title || description ? "mt-4" : ""}>{children}</div>
    </section>
  );
}

export function Switch({
  id,
  checked,
  onChange,
  label,
  description,
  disabled,
}: {
  id: string;
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  description?: string;
  disabled?: boolean;
}) {
  return (
    <div className="flex min-h-[44px] items-start justify-between gap-3 border-t border-gray-100 py-2 first:border-t-0 first:pt-0">
      <div className="min-w-0 pt-2.5">
        <label
          htmlFor={id}
          className="cursor-pointer text-sm font-medium text-gray-900"
        >
          {label}
        </label>
        {description && (
          <p id={`${id}-description`} className="mt-0.5 text-sm text-gray-600">
            {description}
          </p>
        )}
      </div>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        aria-describedby={description ? `${id}-description` : undefined}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className="flex min-h-[44px] shrink-0 items-center gap-2 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-600 disabled:opacity-50"
      >
        <span
          aria-hidden="true"
          className="min-w-5 text-right text-xs font-medium text-gray-600"
        >
          {checked ? "On" : "Off"}
        </span>
        <span
          aria-hidden="true"
          className={`flex h-6 w-11 items-center rounded-full transition-colors motion-reduce:transition-none ${
            checked ? "bg-teal-600" : "bg-gray-300"
          }`}
        >
          <span
            className={`block h-5 w-5 rounded-full bg-white shadow transition-transform motion-reduce:transition-none ${
              checked ? "translate-x-5" : "translate-x-0.5"
            }`}
          />
        </span>
      </button>
    </div>
  );
}

export function NumberField({
  id,
  label,
  value,
  onChange,
  suffix,
  min,
  max,
  visibleLabel,
}: {
  id: string;
  label: string;
  value: number;
  onChange: (n: number) => void;
  suffix?: string;
  min?: number;
  max?: number;
  visibleLabel?: boolean;
}) {
  const rangeError =
    (min !== undefined && value < min) || (max !== undefined && value > max);

  return (
    <span className="inline-flex flex-col items-start gap-1">
      <label
        htmlFor={id}
        className={
          visibleLabel ? "text-xs font-medium text-gray-700" : "sr-only"
        }
      >
        {label}
      </label>
      <span className="inline-flex items-center gap-2">
        <input
          id={id}
          type="number"
          inputMode="numeric"
          min={min}
          max={max}
          value={value}
          aria-invalid={rangeError || undefined}
          aria-describedby={
            rangeError ? `${id}-range` : suffix ? `${id}-suffix` : undefined
          }
          onChange={(e) => {
            const n = e.target.valueAsNumber;
            if (Number.isInteger(n)) onChange(n);
          }}
          className="min-h-[44px] w-20 rounded-lg border border-gray-300 px-2 py-1 text-base focus:outline-none focus:ring-2 focus:ring-teal-500"
        />
        {suffix && (
          <span id={`${id}-suffix`} className="text-xs text-gray-600">
            {suffix}
          </span>
        )}
      </span>
      {rangeError && (
        <span id={`${id}-range`} className="text-xs text-red-700">
          Enter a number from {min} to {max}.
        </span>
      )}
    </span>
  );
}

export function Radio({
  name,
  value,
  current,
  onChange,
  label,
}: {
  name: string;
  value: string;
  current: string;
  onChange: (v: string) => void;
  label: string;
}) {
  const id = `${name}-${value}`;
  return (
    <span className="inline-flex items-center gap-2">
      <input
        id={id}
        type="radio"
        name={name}
        checked={current === value}
        onChange={() => onChange(value)}
        className="w-4 h-4 text-teal-600"
      />
      <label htmlFor={id} className="text-sm text-gray-800">
        {label}
      </label>
    </span>
  );
}

export function SaveBar({
  dirty,
  saving,
  message,
  error,
  onSave,
}: {
  dirty: boolean;
  saving: boolean;
  message: string | null;
  error?: boolean;
  onSave: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-3 pt-2">
      <button
        type="button"
        onClick={onSave}
        disabled={!dirty || saving}
        className="min-h-[44px] rounded-lg action-primary px-4 text-sm font-medium disabled:opacity-50"
      >
        {saving ? "Saving…" : "Save changes"}
      </button>
      {message && (
        <p
          role={error ? "alert" : "status"}
          className={error ? "text-sm text-red-700" : "text-sm text-gray-600"}
        >
          {message}
        </p>
      )}
      {dirty && !message && (
        <p className="text-sm text-amber-700">Unsaved changes</p>
      )}
    </div>
  );
}

/** Shown in place of a tab whose storage is not deployed yet. */
export function NotEnabled({ what }: { what: string }) {
  return (
    <Card>
      <p className="text-sm text-gray-700">{what} unavailable right now.</p>
    </Card>
  );
}
