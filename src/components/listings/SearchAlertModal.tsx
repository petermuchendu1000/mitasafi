"use client";

import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { createPortal } from "react-dom";
import { CheckCircle2, Mail, X } from "lucide-react";
import type { SearchCriteria } from "@/lib/search/criteria-hash";
import {
  readSearchAlertReceipt,
  type SearchAlertReceipt,
} from "@/lib/search-alerts/view";

type Frequency = "instant" | "daily" | "weekly";

interface SearchAlertModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: (receipt: SearchAlertReceipt) => void;
  searchCriteria: SearchCriteria;
  isAuthenticated?: boolean;
  userId?: string;
  userEmail?: string;
  userPhone?: string;
  initialError?: string | null;
  source?:
    | "manual"
    | "no_results"
    | "unavailable_listing"
    | "similar_search"
    | "find_my_home";
}

const frequencies: { value: Frequency; label: string }[] = [
  { value: "instant", label: "Hourly" },
  { value: "daily", label: "Daily" },
  { value: "weekly", label: "Weekly" },
];
const focusClass =
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700";

function criteriaName(criteria: SearchCriteria) {
  const parts: string[] = [];
  if (criteria.bedroomsMin === 0 && criteria.bedroomsMax === 0)
    parts.push("Studios");
  else if (
    criteria.bedroomsMin !== undefined &&
    criteria.bedroomsMin === criteria.bedroomsMax
  )
    parts.push(`${criteria.bedroomsMin} bed`);
  else if (criteria.bedroomsMin !== undefined)
    parts.push(`${criteria.bedroomsMin}+ beds`);
  if (criteria.propertyTypes?.length)
    parts.push(criteria.propertyTypes[0].replace(/[_-]/g, " "));
  if (criteria.areas?.length) parts.push(`in ${criteria.areas[0]}`);
  if (criteria.areas && criteria.areas.length > 1)
    parts.push(`and ${criteria.areas.length - 1} more`);
  return (
    parts.join(" ") ||
    (criteria.intent === "sale" ? "New properties for sale" : "New rentals")
  );
}

export function SearchAlertModal(props: SearchAlertModalProps) {
  if (!props.isOpen || typeof document === "undefined") return null;
  return createPortal(<SearchAlertModalContent {...props} />, document.body);
}

function SearchAlertModalContent({
  onClose,
  onSuccess,
  searchCriteria,
  isAuthenticated = false,
  userEmail,
  initialError,
  source = "manual",
}: SearchAlertModalProps) {
  const isSale = searchCriteria.intent === "sale";
  const noun = isSale ? "properties for sale" : "rentals";
  const titleId = useId();
  const emailId = useId();
  const frequencyId = useId();
  const [email, setEmail] = useState(userEmail ?? "");
  const [emailEnabled, setEmailEnabled] = useState(true);
  const [smsEnabled, setSmsEnabled] = useState(false);
  const [verifiedPhone, setVerifiedPhone] = useState<string | null>(null);
  const [frequency, setFrequency] = useState<Frequency>("instant");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(initialError ?? null);
  const [receipt, setReceipt] = useState<SearchAlertReceipt | null>(null);
  const controller = useRef<AbortController | null>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const receiptRef = useRef<HTMLHeadingElement>(null);
  const errorRef = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    const previous = document.body.style.overflow;
    const previousFocus = document.activeElement;
    document.body.style.overflow = "hidden";
    emailRef.current?.focus();
    return () => {
      document.body.style.overflow = previous;
      const request = controller.current;
      controller.current = null;
      request?.abort();
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected)
        previousFocus.focus();
    };
  }, []);

  useEffect(() => {
    if (!isAuthenticated) return;
    const request = new AbortController();
    void (async () => {
      try {
        const response = await fetch("/api/search-alerts", {
          signal: request.signal,
          cache: "no-store",
        });
        if (!response.ok) return;
        const data = await response.json();
        if (
          !request.signal.aborted &&
          data?.smsAvailable === true &&
          typeof data.verifiedPhone === "string" &&
          data.verifiedPhone.trim()
        ) {
          setVerifiedPhone(data.verifiedPhone);
        }
      } catch {
        // Email stays available when the account capability check fails.
      }
    })();
    return () => request.abort();
  }, [isAuthenticated]);

  useEffect(() => {
    if (receipt) receiptRef.current?.focus();
  }, [receipt]);
  useEffect(() => {
    if (error) errorRef.current?.focus();
  }, [error]);

  function moveFocus(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") {
      onClose();
      return;
    }
    if (event.key !== "Tab") return;
    const elements = Array.from(
      dialog.current?.querySelectorAll<HTMLElement>(
        "button:not(:disabled), a[href], input:not([type=hidden]):not(:disabled), select:not(:disabled)",
      ) ?? [],
    );
    const first = elements[0];
    const last = elements.at(-1);
    if (
      event.shiftKey &&
      (document.activeElement === first ||
        !elements.includes(document.activeElement as HTMLElement))
    ) {
      event.preventDefault();
      last?.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first?.focus();
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (controller.current) return;
    const address = email.trim();
    const phone = verifiedPhone && smsEnabled ? verifiedPhone : null;
    if (emailEnabled && !address) {
      setError("Enter your email address.");
      return;
    }
    if (!emailEnabled && !phone) {
      setError("Choose email or text message for this alert.");
      return;
    }
    const request = new AbortController();
    controller.current = request;
    setPending(true);
    setError(null);
    const timeout = window.setTimeout(() => request.abort(), 15_000);
    try {
      const response = await fetch("/api/search-alerts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: request.signal,
        body: JSON.stringify({
          intent: searchCriteria.intent ?? "rent",
          email: emailEnabled ? address : null,
          phone,
          name: criteriaName(searchCriteria).slice(0, 100),
          frequency,
          notify_email: emailEnabled,
          notify_sms: Boolean(phone),
          areas: searchCriteria.areas,
          property_types: searchCriteria.propertyTypes,
          bedrooms_min: searchCriteria.bedroomsMin,
          bedrooms_max: searchCriteria.bedroomsMax,
          price_min: searchCriteria.priceMin,
          price_max: searchCriteria.priceMax,
          verified_only: searchCriteria.verifiedOnly,
          available_now: searchCriteria.availableNow,
          has_tour: searchCriteria.hasTour,
          browse_filters: searchCriteria.browseFilters,
          search_query: searchCriteria.query?.trim() || undefined,
          source,
        }),
      });
      const data = await response.json().catch(() => null);
      if (request.signal.aborted) throw new Error();
      const confirmed = response.ok ? readSearchAlertReceipt(data) : null;
      if (!confirmed) {
        setError(
          response.status < 500 && typeof data?.error === "string"
            ? data.error
            : "We couldn’t confirm the alert. Try again.",
        );
        return;
      }
      setReceipt(confirmed);
      onSuccess?.(confirmed);
    } catch {
      if (controller.current === request)
        setError("We couldn’t confirm the alert. Try again.");
    } finally {
      window.clearTimeout(timeout);
      if (controller.current === request) {
        controller.current = null;
        setPending(false);
      }
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5">
      <div
        className="absolute inset-0 bg-black/40"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onKeyDown={moveFocus}
        className="relative max-h-[calc(100dvh-1.5rem)] w-full max-w-md overflow-y-auto rounded-xl bg-white shadow-lg sm:max-h-[calc(100dvh-2.5rem)]"
      >
        <header className="flex items-center justify-between gap-4 border-b border-gray-200 px-4 py-2.5 sm:px-6">
          <h2 id={titleId} className="text-lg font-semibold text-gray-950">
            {isSale ? "Property sale alerts" : "Rental alerts"}
          </h2>
          <button
            type="button"
            aria-label="Close alerts"
            onClick={onClose}
            className={`inline-grid size-11 shrink-0 place-items-center rounded-md text-gray-600 hover:bg-gray-50 ${focusClass}`}
          >
            <X size={19} aria-hidden="true" />
          </button>
        </header>
        {receipt ? (
          <div className="space-y-4 p-4 sm:p-6">
            {receipt.confirmationRequired ? (
              <Mail size={25} className="text-brand-700" aria-hidden="true" />
            ) : (
              <CheckCircle2
                size={25}
                className="text-brand-700"
                aria-hidden="true"
              />
            )}
            <h3
              ref={receiptRef}
              tabIndex={-1}
              className="rounded text-xl font-semibold text-gray-950 focus:outline-none"
            >
              {receipt.confirmationRequired
                ? receipt.confirmationSent
                  ? "Check your email"
                  : "Check your inbox"
                : receipt.verified
                  ? "Alert active"
                  : "Alert saved"}
            </h3>
            <p className="text-sm leading-relaxed text-gray-600">
              {receipt.confirmationRequired
                ? receipt.confirmationSent
                  ? "Use the link in your email to turn on email alerts for this search."
                  : "If a confirmation link is needed, it can take a minute to arrive. Check your inbox and spam folder, or try again in 15 minutes."
                : receipt.verified
                  ? `We’ll notify you when new ${noun} match this search. You can stop alerts from any message.`
                  : "You can check this alert’s status in Saved searches."}
            </p>
            <button
              type="button"
              onClick={onClose}
              className={`action-primary inline-flex min-h-11 items-center justify-center rounded-lg px-4 py-2 text-sm font-semibold ${focusClass}`}
            >
              Done
            </button>
          </div>
        ) : (
          <form
            className="space-y-5 p-4 sm:p-6"
            onSubmit={submit}
            aria-busy={pending}
          >
            <p className="text-sm leading-relaxed text-gray-600">
              Get notified when new {noun} match this search.
            </p>
            {verifiedPhone && (
              <fieldset className="space-y-1.5">
                <legend className="mb-1 text-sm font-semibold text-gray-900">
                  How should we notify you?
                </legend>
                <label className="flex min-h-11 items-center gap-2.5 text-sm text-gray-800">
                  <input
                    type="checkbox"
                    checked={emailEnabled}
                    onChange={(event) => setEmailEnabled(event.target.checked)}
                    className="size-4 accent-brand-700"
                  />
                  Email
                </label>
                <label className="flex min-h-11 items-center gap-2.5 text-sm text-gray-800">
                  <input
                    type="checkbox"
                    checked={smsEnabled}
                    onChange={(event) => setSmsEnabled(event.target.checked)}
                    className="size-4 accent-brand-700"
                  />
                  Text message to your verified number ending in{" "}
                  {verifiedPhone.slice(-4)}
                </label>
              </fieldset>
            )}
            {emailEnabled && (
              <div className="space-y-2">
                <label
                  htmlFor={emailId}
                  className="block text-sm font-semibold text-gray-900"
                >
                  Email address
                </label>
                <input
                  ref={emailRef}
                  id={emailId}
                  name="email"
                  type="email"
                  autoComplete="email"
                  required
                  maxLength={254}
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  className={`min-h-12 w-full rounded-lg border border-gray-300 px-3 text-base text-gray-950 placeholder:text-gray-500 ${focusClass}`}
                  placeholder="you@example.com"
                />
              </div>
            )}
            <div className="space-y-2">
              <label
                htmlFor={frequencyId}
                className="block text-sm font-semibold text-gray-900"
              >
                How often?
              </label>
              <select
                id={frequencyId}
                name="frequency"
                value={frequency}
                onChange={(event) =>
                  setFrequency(event.target.value as Frequency)
                }
                className={`min-h-12 w-full rounded-lg border border-gray-300 bg-white px-3 text-base text-gray-950 ${focusClass}`}
              >
                {frequencies.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </div>
            {error && (
              <p
                role="alert"
                tabIndex={-1}
                ref={errorRef}
                className="rounded text-sm text-red-700 focus:outline-none"
              >
                {error}
              </p>
            )}
            <button
              type="submit"
              disabled={pending}
              className={`action-primary inline-flex min-h-11 w-full items-center justify-center rounded-lg px-4 py-2.5 text-sm font-semibold disabled:opacity-60 ${focusClass}`}
            >
              {pending ? "Saving alert…" : "Set up alert"}
            </button>
            <p className="text-sm text-gray-600">
              You can unsubscribe from any alert message.
            </p>
          </form>
        )}
      </div>
    </div>
  );
}

export default SearchAlertModal;
