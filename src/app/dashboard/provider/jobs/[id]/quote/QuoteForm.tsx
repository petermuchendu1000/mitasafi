"use client";

import { useRef, useState, useTransition } from "react";
import type { FormEvent } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown, Plus, Trash2 } from "lucide-react";
import { useToast } from "@/components/ui";
import type { QuoteBreakdownItem, QuoteFormData } from "@/types/bookings";
import { submitQuote } from "./actions";
import styles from "./quote-compose.module.css";

interface DraftItem {
  key: number;
  label: string;
  amount: string;
  quantity: string;
  note: string;
}

const money = new Intl.NumberFormat("en-KE", {
  style: "currency",
  currency: "KES",
  currencyDisplay: "code",
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

function priceInCents(value: string) {
  const price = Number(value);
  const cents = Math.round(price * 100);
  return price > 0 && Number.isSafeInteger(cents) && cents / 100 === price
    ? cents
    : 0;
}

function quantityOf(value: string) {
  const quantity = value === "" ? 1 : Number(value);
  return Number.isSafeInteger(quantity) && quantity >= 1 ? quantity : 0;
}

function itemId(key: number, field: keyof QuoteBreakdownItem) {
  return `quote-item-${key}-${field}`;
}

function draftItem(key: number, item?: QuoteBreakdownItem): DraftItem {
  return {
    key,
    label: item?.label ?? "",
    amount: item?.amount == null ? "" : String(item.amount),
    quantity: String(item?.quantity ?? 1),
    note: item?.note ?? "",
  };
}

function lineTotal(item: DraftItem) {
  return item.label.trim()
    ? priceInCents(item.amount) * quantityOf(item.quantity)
    : 0;
}

export function QuoteForm({
  bookingId,
  initialData,
  isRevision,
}: {
  bookingId: string;
  initialData?: QuoteFormData;
  isRevision: boolean;
}) {
  const router = useRouter();
  const { success } = useToast();
  const [pending, startTransition] = useTransition();
  const [items, setItems] = useState(() =>
    initialData?.breakdown.length
      ? initialData.breakdown.map((item, index) => draftItem(index, item))
      : [draftItem(0)],
  );
  const [description, setDescription] = useState(
    initialData?.description ?? "",
  );
  const [validity, setValidity] = useState(
    String(initialData?.validityDays ?? 7),
  );
  const [manualTotal, setManualTotal] = useState(
    initialData ? String(initialData.quotedPrice) : "",
  );
  const subtotal = items.reduce((sum, item) => sum + lineTotal(item), 0);
  const [adjusted, setAdjusted] = useState(() =>
    Boolean(
      initialData && priceInCents(String(initialData.quotedPrice)) !== subtotal,
    ),
  );
  const [error, setError] = useState<{ message: string; input?: string }>();
  const nextKey = useRef(items.length);
  const sending = useRef(false);
  const generalError = useRef<HTMLParagraphElement>(null);
  const total = adjusted ? priceInCents(manualTotal) : subtotal;

  function showError(message: string, input?: string) {
    setError({ message, input });
    requestAnimationFrame(() => {
      if (input) document.getElementById(input)?.focus();
      else generalError.current?.focus();
    });
  }

  function addItem() {
    const key = nextKey.current++;
    setItems((current) => [...current, draftItem(key)]);
    requestAnimationFrame(() =>
      document.getElementById(itemId(key, "label"))?.focus(),
    );
  }

  function removeItem(index: number) {
    const neighbour = items[index + 1] ?? items[index - 1];
    setItems((current) => current.filter((_, i) => i !== index));
    setError(undefined);
    if (neighbour)
      document.getElementById(itemId(neighbour.key, "label"))?.focus();
  }

  function updateItem(
    key: number,
    field: keyof QuoteBreakdownItem,
    value: string,
  ) {
    setItems((current) =>
      current.map((item) =>
        item.key === key ? { ...item, [field]: value } : item,
      ),
    );
    setError(undefined);
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current) return;

    const breakdown: QuoteBreakdownItem[] = [];
    for (const item of items) {
      const label = item.label.trim();
      const note = item.note.trim();
      if (!label && !item.amount && quantityOf(item.quantity) === 1 && !note)
        continue;
      const cents = priceInCents(item.amount);
      const quantity = quantityOf(item.quantity);
      if (!label)
        return showError(
          "Enter a name for this item.",
          itemId(item.key, "label"),
        );
      if (!cents)
        return showError(
          "Enter a price above zero with up to two decimal places.",
          itemId(item.key, "amount"),
        );
      if (!quantity)
        return showError(
          "Enter a whole quantity of at least 1.",
          itemId(item.key, "quantity"),
        );
      breakdown.push({
        label,
        amount: cents / 100,
        ...(quantity > 1 && { quantity }),
        ...(note && { note }),
      });
    }
    if (!breakdown.length)
      return showError("Add at least one item.", itemId(items[0].key, "label"));
    if (!Number.isSafeInteger(subtotal) || !Number.isSafeInteger(total)) {
      return showError(
        "This total is too large. Check the item prices and quantities.",
      );
    }
    if (!total)
      return showError(
        "Enter a total above zero with up to two decimal places.",
        "quote-manual-total",
      );
    const validityDays = Number(validity);
    if (
      !Number.isInteger(validityDays) ||
      validityDays < 1 ||
      validityDays > 90
    ) {
      return showError("Enter a whole number from 1 to 90.", "quote-validity");
    }

    setError(undefined);
    sending.current = true;
    startTransition(async () => {
      try {
        const result = await submitQuote(bookingId, {
          quotedPrice: total / 100,
          breakdown,
          description: description.trim(),
          validityDays,
        });
        if (!result.success) {
          showError(result.error || "We couldn’t send the quote. Try again.");
          return;
        }
        success(isRevision ? "Revised quote sent" : "Quote sent");
        router.replace(`/dashboard/provider/jobs/${bookingId}`);
      } catch {
        showError("We couldn’t send the quote. Try again.");
      } finally {
        sending.current = false;
      }
    });
  }

  function fieldError(id: string) {
    return error?.input === id ? (
      <span id={`${id}-error`} className={styles.error} role="alert">
        {error.message}
      </span>
    ) : null;
  }

  function errorProps(id: string) {
    return error?.input === id
      ? { "aria-invalid": true as const, "aria-describedby": `${id}-error` }
      : {};
  }

  return (
    <form onSubmit={handleSubmit} noValidate className={styles.form}>
      <fieldset disabled={pending} className={styles.fields}>
        <section className={styles.section} aria-labelledby="quote-items-title">
          <h2 id="quote-items-title">Price breakdown</h2>
          <div className={styles.items}>
            {items.map((item, index) => {
              const labelId = itemId(item.key, "label");
              const priceId = itemId(item.key, "amount");
              const quantityId = itemId(item.key, "quantity");
              const noteId = itemId(item.key, "note");
              return (
                <fieldset
                  key={item.key}
                  className={styles.item}
                  aria-label={`Item ${index + 1}`}
                >
                  <div className={styles.itemTop}>
                    <div className={styles.field}>
                      <label htmlFor={labelId}>Item or service</label>
                      <input
                        id={labelId}
                        value={item.label}
                        placeholder="e.g. Cleaning labour"
                        onChange={(event) =>
                          updateItem(item.key, "label", event.target.value)
                        }
                        {...errorProps(labelId)}
                      />
                      {fieldError(labelId)}
                    </div>
                    {items.length > 1 && (
                      <button
                        type="button"
                        className={styles.remove}
                        onClick={() => removeItem(index)}
                        aria-label={`Remove item ${index + 1}`}
                      >
                        <Trash2 size={18} aria-hidden="true" />
                      </button>
                    )}
                  </div>
                  <div className={styles.itemNumbers}>
                    <div className={styles.field}>
                      <label htmlFor={priceId}>Unit price (KES)</label>
                      <input
                        id={priceId}
                        type="number"
                        inputMode="decimal"
                        min="0.01"
                        step="0.01"
                        value={item.amount}
                        placeholder="0.00"
                        onChange={(event) =>
                          updateItem(item.key, "amount", event.target.value)
                        }
                        {...errorProps(priceId)}
                      />
                      {fieldError(priceId)}
                    </div>
                    <div className={styles.field}>
                      <label htmlFor={quantityId}>Quantity</label>
                      <input
                        id={quantityId}
                        type="number"
                        inputMode="numeric"
                        min="1"
                        step="1"
                        value={item.quantity}
                        onChange={(event) =>
                          updateItem(item.key, "quantity", event.target.value)
                        }
                        {...errorProps(quantityId)}
                      />
                      {fieldError(quantityId)}
                    </div>
                  </div>
                  <details className={styles.itemNote}>
                    <summary>
                      {item.note.trim() ? "Item note" : "Add item note"}{" "}
                      <ChevronDown size={15} aria-hidden="true" />
                    </summary>
                    <label className="sr-only" htmlFor={noteId}>
                      Item note
                    </label>
                    <input
                      id={noteId}
                      value={item.note}
                      placeholder="e.g. Includes supplies"
                      onChange={(event) =>
                        updateItem(item.key, "note", event.target.value)
                      }
                    />
                  </details>
                </fieldset>
              );
            })}
          </div>
          <button type="button" className={styles.add} onClick={addItem}>
            <Plus size={17} aria-hidden="true" /> Add item
          </button>
        </section>

        <section
          className={styles.section}
          aria-labelledby="quote-details-title"
        >
          <h2 id="quote-details-title">Quote details</h2>
          <div className={styles.field}>
            <label htmlFor="quote-description">
              What’s included{" "}
              <span className={styles.optional}>(optional)</span>
            </label>
            <textarea
              id="quote-description"
              rows={3}
              value={description}
              placeholder="Describe the scope or any limits."
              onChange={(event) => setDescription(event.target.value)}
            />
          </div>
          <div className={styles.field}>
            <label htmlFor="quote-validity">Valid for (days)</label>
            <input
              id="quote-validity"
              className={styles.validity}
              type="number"
              inputMode="numeric"
              min="1"
              max="90"
              step="1"
              value={validity}
              onChange={(event) => {
                setValidity(event.target.value);
                setError(undefined);
              }}
              {...errorProps("quote-validity")}
            />
            {fieldError("quote-validity")}
          </div>
        </section>

        <section className={styles.section} aria-labelledby="quote-total-title">
          <div className={styles.summary}>
            <h2 id="quote-total-title">Quote total</h2>
            <output aria-live="polite" aria-label="Quote total">
              {Number.isSafeInteger(total)
                ? money.format(total / 100)
                : "Total unavailable"}
            </output>
          </div>
          <label className={styles.adjust}>
            <input
              type="checkbox"
              checked={adjusted}
              onChange={(event) => {
                setAdjusted(event.target.checked);
                if (
                  event.target.checked &&
                  !manualTotal &&
                  Number.isSafeInteger(subtotal) &&
                  subtotal > 0
                ) {
                  setManualTotal(String(subtotal / 100));
                }
                setError(undefined);
              }}
            />
            Set a different total
          </label>
          {adjusted && (
            <div className={styles.field}>
              <label htmlFor="quote-manual-total">Custom total (KES)</label>
              <input
                id="quote-manual-total"
                type="number"
                inputMode="decimal"
                min="0.01"
                step="0.01"
                value={manualTotal}
                onChange={(event) => {
                  setManualTotal(event.target.value);
                  setError(undefined);
                }}
                {...errorProps("quote-manual-total")}
              />
              {fieldError("quote-manual-total")}
              <p className={styles.hint}>
                Item subtotal{" "}
                {Number.isSafeInteger(subtotal)
                  ? money.format(subtotal / 100)
                  : "unavailable"}
                . The customer will see the item prices and your custom total.
              </p>
            </div>
          )}
        </section>
      </fieldset>
      {error && !error.input && (
        <p
          className={styles.error}
          ref={generalError}
          role="alert"
          tabIndex={-1}
        >
          {error.message}
        </p>
      )}
      <button
        type="submit"
        className={`action-primary ${styles.submit}`}
        disabled={pending}
      >
        {pending
          ? "Sending…"
          : isRevision
            ? "Send revised quote"
            : "Send quote"}
      </button>
    </form>
  );
}
