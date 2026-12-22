"use client";

import {
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
} from "react";
import { ChevronDown } from "lucide-react";
import { journeyInputClass, journeyLabelClass } from "./JourneyInputs";

interface NeighbourhoodComboboxProps {
  id: string;
  label: string;
  value: string;
  options: readonly string[];
  disabled?: boolean;
  onChange: (value: string) => void;
}

export function NeighbourhoodCombobox({
  id,
  label,
  value,
  options,
  disabled = false,
  onChange,
}: NeighbourhoodComboboxProps) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = `${id}-listbox`;
  const hintId = `${id}-hint`;
  const sortedOptions = useMemo(
    () => [...options].sort((a, b) => a.localeCompare(b, "en-KE")),
    [options],
  );
  const exactSuggestion = sortedOptions.some(
    (option) => option.toLocaleLowerCase() === value.trim().toLocaleLowerCase(),
  );
  const query = exactSuggestion ? "" : value.trim().toLocaleLowerCase();
  const filteredOptions = query
    ? sortedOptions.filter((option) =>
        option.toLocaleLowerCase().includes(query),
      )
    : sortedOptions;

  function showOptions() {
    if (disabled) return;
    const exactIndex = filteredOptions.findIndex(
      (option) => option.toLocaleLowerCase() === value.trim().toLocaleLowerCase(),
    );
    setOpen(true);
    setActiveIndex(
      exactIndex >= 0 ? exactIndex : filteredOptions.length ? 0 : -1,
    );
  }

  function choose(option: string) {
    onChange(option);
    setOpen(false);
    setActiveIndex(-1);
    inputRef.current?.focus({ preventScroll: true });
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) {
        showOptions();
        return;
      }
      if (!filteredOptions.length) return;
      const direction = event.key === "ArrowDown" ? 1 : -1;
      setActiveIndex((current) =>
        current < 0
          ? 0
          : (current + direction + filteredOptions.length) % filteredOptions.length,
      );
      return;
    }
    if (event.key === "Enter" && open && activeIndex >= 0) {
      const option = filteredOptions[activeIndex];
      if (option) {
        event.preventDefault();
        choose(option);
      }
      return;
    }
    if (event.key === "Escape" && open) {
      event.preventDefault();
      setOpen(false);
      setActiveIndex(-1);
      return;
    }
    if (event.key === "Tab") setOpen(false);
  }

  function onBlur(event: FocusEvent<HTMLDivElement>) {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      setOpen(false);
      setActiveIndex(-1);
    }
  }

  return (
    <div className="relative" onBlur={onBlur}>
      <label htmlFor={id} className={journeyLabelClass}>
        {label} <span className="font-normal text-gray-500">(optional)</span>
      </label>
      <div className="relative flex gap-2">
        <input
          ref={inputRef}
          id={id}
          type="text"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={listId}
          aria-activedescendant={
            open && activeIndex >= 0 && filteredOptions[activeIndex]
              ? `${id}-option-${activeIndex}`
              : undefined
          }
          aria-describedby={hintId}
          autoComplete="off"
          maxLength={100}
          disabled={disabled}
          value={value}
          placeholder={disabled ? "Choose a town first" : "Any neighbourhood"}
          onFocus={showOptions}
          onClick={showOptions}
          onChange={(event) => {
            onChange(event.target.value);
            setOpen(true);
            setActiveIndex(filteredOptions.length ? 0 : -1);
          }}
          onKeyDown={onKeyDown}
          className={journeyInputClass}
        />
        <button
          type="button"
          disabled={disabled}
          aria-label={`Show ${label.toLowerCase()} options`}
          aria-expanded={open}
          aria-controls={listId}
          onClick={() => {
            if (open) setOpen(false);
            else {
              inputRef.current?.focus({ preventScroll: true });
              showOptions();
            }
          }}
          className="inline-grid min-h-12 w-12 shrink-0 place-items-center rounded-lg border border-gray-300 bg-white text-gray-700 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <ChevronDown className="size-5" aria-hidden="true" />
        </button>
      </div>
      <p id={hintId} className="mt-1 text-xs text-gray-500">
        Choose a suggestion or type any neighbourhood.
      </p>
      {open && !disabled && (
        <ul
          id={listId}
          role="listbox"
          aria-label={`${label} suggestions`}
          className="absolute z-30 mt-1 max-h-64 w-full overflow-y-auto rounded-lg border border-gray-300 bg-white p-1 shadow-lg"
        >
          {filteredOptions.length ? (
            filteredOptions.map((option, index) => (
              <li
                id={`${id}-option-${index}`}
                key={option}
                role="option"
                aria-selected={value === option}
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => setActiveIndex(index)}
                onClick={() => choose(option)}
                className={`cursor-pointer rounded-md px-3 py-2.5 text-sm ${
                  index === activeIndex
                    ? "bg-brand-50 text-brand-950"
                    : "text-gray-800"
                }`}
              >
                {option}
              </li>
            ))
          ) : (
            <li role="presentation" className="px-3 py-2.5 text-sm text-gray-600">
              No suggestion matches. Keep typing to use this neighbourhood.
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
