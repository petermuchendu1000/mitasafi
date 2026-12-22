"use client";

import { MAX_SEARCH_BEDROOMS, normalizeBedroomInput } from "@/lib/listings/search-bedrooms";
import { formatBudgetInput, parseBudgetInput } from "@/lib/find-my-home/input-format";

export const journeyInputClass =
  "min-h-12 w-full rounded-lg border border-gray-300 bg-white px-3 text-base text-gray-950 placeholder:text-gray-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700";
export const journeyLabelClass = "mb-1.5 block text-sm font-semibold text-gray-900";

interface BudgetInputProps {
  id: string;
  label: string;
  value: number | null;
  maximum: number;
  placeholder: string;
  onChange: (value: number | null) => void;
}

export function BudgetInput({
  id,
  label,
  value,
  maximum,
  placeholder,
  onChange,
}: BudgetInputProps) {
  return (
    <div>
      <label htmlFor={id} className={journeyLabelClass}>{label}</label>
      <input
        id={id}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        maxLength={String(maximum).length + 4}
        value={formatBudgetInput(value)}
        onChange={(event) => onChange(parseBudgetInput(event.target.value, maximum))}
        className={journeyInputClass}
        placeholder={placeholder}
      />
    </div>
  );
}

interface BedroomInputProps {
  id: string;
  label: string;
  value: number | null;
  onChange: (value: number | null) => void;
}

export function BedroomInput({ id, label, value, onChange }: BedroomInputProps) {
  return (
    <div>
      <label htmlFor={id} className={journeyLabelClass}>{label}</label>
      <input
        id={id}
        type="number"
        inputMode="numeric"
        min={0}
        max={MAX_SEARCH_BEDROOMS}
        step={1}
        value={value ?? ""}
        onChange={(event) => onChange(normalizeBedroomInput(event.target.value))}
        className={journeyInputClass}
        placeholder="Any"
        aria-describedby={`${id}-hint`}
      />
      <p id={`${id}-hint`} className="mt-1 text-xs text-gray-500">0 to {MAX_SEARCH_BEDROOMS} bedrooms.</p>
    </div>
  );
}
