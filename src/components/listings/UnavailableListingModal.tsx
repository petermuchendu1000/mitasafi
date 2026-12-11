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
import { Bell, Check, Mail, X } from "lucide-react";
import {
  readSearchAlertReceipt,
  type SearchAlertReceipt,
} from "@/lib/search-alerts/view";

interface UnavailableListing {
  id: string;
  title: string;
  area: string;
  property_type: string;
  bedrooms?: number | null;
  rent_amount: number;
  status: "rented" | "paused" | "archived";
}

interface UnavailableListingModalProps {
  isOpen: boolean;
  onClose: () => void;
  listing: UnavailableListing;
  isAuthenticated?: boolean;
  userEmail?: string;
}

type Mode = "same" | "similar";
type WaitlistStatus =
  | "none"
  | "waiting"
  | "confirmation_needed"
  | "notified"
  | "delivery_unavailable";

const focusClass =
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700";
const secondaryClass = `inline-flex min-h-11 items-center justify-center rounded-md border border-gray-300 bg-white px-4 text-sm font-semibold text-gray-800 hover:bg-gray-50 disabled:opacity-50 ${focusClass}`;
const primaryClass = `action-primary min-h-11 rounded-md px-4 text-sm font-semibold disabled:opacity-50 ${focusClass}`;

const exactNotices: Record<
  Exclude<WaitlistStatus, "none">,
  {
    title: string;
    detail: string;
  }
> = {
  waiting: {
    title: "Availability alert on",
    detail: "We’ll send you one email if this listing goes back on the market.",
  },
  confirmation_needed: {
    title: "Check your email",
    detail:
      "Use the confirmation link to turn on this alert. If the email doesn’t arrive, check spam or request another link with the same address.",
  },
  notified: {
    title: "Previous alert sent",
    detail: "You can set another availability alert for this rental.",
  },
  delivery_unavailable: {
    title: "The last alert couldn’t be sent",
    detail: "Request another alert to keep following this rental.",
  },
};

function readWaitlistStatus(value: unknown): WaitlistStatus | null {
  if (!value || typeof value !== "object" || !("status" in value)) return null;
  const status = value.status;
  return status === "none" ||
    status === "waiting" ||
    status === "confirmation_needed" ||
    status === "notified" ||
    status === "delivery_unavailable"
    ? status
    : null;
}

export function UnavailableListingModal(props: UnavailableListingModalProps) {
  if (!props.isOpen || typeof document === "undefined") return null;
  return createPortal(<RentalAlertDialog {...props} />, document.body);
}

function RentalAlertDialog({
  onClose,
  listing,
  isAuthenticated = false,
  userEmail,
}: UnavailableListingModalProps) {
  const titleId = useId();
  const summaryId = useId();
  const emailId = useId();
  const titleRef = useRef<HTMLHeadingElement>(null);
  const noticeRef = useRef<HTMLHeadingElement>(null);
  const errorRef = useRef<HTMLParagraphElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const actionRequest = useRef<AbortController | null>(null);
  const statusRequest = useRef<AbortController | null>(null);
  const canFollowListing =
    listing.status === "paused" || listing.status === "rented";
  const statusUrl = `/api/listing-waitlist?listing_id=${encodeURIComponent(listing.id)}`;

  const [mode, setMode] = useState<Mode>(canFollowListing ? "same" : "similar");
  const [email, setEmail] = useState(userEmail ?? "");
  const [waitlistStatus, setWaitlistStatus] = useState<WaitlistStatus>("none");
  const [similarReceipt, setSimilarReceipt] =
    useState<SearchAlertReceipt | null>(null);
  const [listingAvailable, setListingAvailable] = useState(false);
  const [stopped, setStopped] = useState(false);
  const [pending, setPending] = useState<"submit" | "stop" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const exact = mode === "same" && canFollowListing;
  const exactNotice =
    exact && waitlistStatus !== "none" ? exactNotices[waitlistStatus] : null;
  const showForm = exact
    ? !listingAvailable && waitlistStatus !== "waiting"
    : similarReceipt === null;
  const canStop =
    exact &&
    isAuthenticated &&
    !listingAvailable &&
    (waitlistStatus === "waiting" ||
      waitlistStatus === "confirmation_needed" ||
      waitlistStatus === "delivery_unavailable");

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    const previouslyFocused = document.activeElement;
    document.body.style.overflow = "hidden";
    titleRef.current?.focus();
    return () => {
      document.body.style.overflow = previousOverflow;
      actionRequest.current?.abort();
      actionRequest.current = null;
      if (
        previouslyFocused instanceof HTMLElement &&
        previouslyFocused.isConnected
      )
        previouslyFocused.focus();
    };
  }, []);

  useEffect(() => {
    if (!isAuthenticated || !canFollowListing) return;
    const controller = new AbortController();
    statusRequest.current = controller;
    const timeout = window.setTimeout(() => controller.abort(), 6_000);
    void (async () => {
      try {
        const response = await fetch(statusUrl, {
          cache: "no-store",
          signal: controller.signal,
        });
        if (!response.ok) return;
        const status = readWaitlistStatus(await response.json());
        if (!controller.signal.aborted && status) setWaitlistStatus(status);
      } catch {
        // Joining remains available when the account status check fails.
      } finally {
        window.clearTimeout(timeout);
        if (statusRequest.current === controller) statusRequest.current = null;
      }
    })();
    return () => {
      controller.abort();
      window.clearTimeout(timeout);
    };
  }, [canFollowListing, isAuthenticated, statusUrl]);

  useEffect(() => {
    if (
      exactNotice ||
      (exact && (listingAvailable || stopped)) ||
      (!exact && similarReceipt)
    )
      noticeRef.current?.focus();
  }, [exact, exactNotice, listingAvailable, similarReceipt, stopped]);

  useEffect(() => {
    if (error) errorRef.current?.focus();
  }, [error]);

  function trapFocus(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") {
      event.stopPropagation();
      onClose();
      return;
    }
    if (event.key !== "Tab") return;
    const focusable = Array.from(
      dialogRef.current?.querySelectorAll<HTMLElement>(
        "button:not(:disabled), a[href], input:not(:disabled)",
      ) ?? [],
    );
    const first = focusable[0];
    const last = focusable.at(-1);
    if (
      event.shiftKey &&
      (document.activeElement === first ||
        !focusable.includes(document.activeElement as HTMLElement))
    ) {
      event.preventDefault();
      last?.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first?.focus();
    }
  }

  function changeMode(next: Mode) {
    setMode(next);
    setError(null);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const address = email.trim();
    if (!address) {
      setError("Enter your email address.");
      return;
    }
    await send("submit", address);
  }

  async function send(action: "submit" | "stop", address?: string) {
    if (actionRequest.current) return;
    if (exact) statusRequest.current?.abort();
    const request = new AbortController();
    actionRequest.current = request;
    setPending(action);
    setError(null);
    setStopped(false);
    const timeout = window.setTimeout(() => request.abort(), 15_000);

    try {
      const response =
        action === "stop"
          ? await fetch(statusUrl, { method: "DELETE", signal: request.signal })
          : await fetch(
              exact ? "/api/listing-waitlist" : "/api/search-alerts",
              {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                signal: request.signal,
                body: JSON.stringify(
                  exact
                    ? { listing_id: listing.id, email: address }
                    : {
                        email: address,
                        name: `Similar to ${listing.title}`.slice(0, 120),
                        frequency: "instant",
                        notify_email: true,
                        areas: [listing.area],
                        property_types: [listing.property_type],
                        bedrooms_min: listing.bedrooms,
                        bedrooms_max:
                          listing.bedrooms == null
                            ? undefined
                            : listing.bedrooms + 1,
                        price_min: Math.floor(listing.rent_amount * 0.8),
                        price_max: Math.ceil(listing.rent_amount * 1.2),
                        source: "unavailable_listing",
                        source_listing_id: listing.id,
                      },
                ),
              },
            );
      const result =
        response.status === 204
          ? null
          : await response.json().catch(() => null);
      if (request.signal.aborted) throw new Error();
      if (action === "stop" && response.status === 204) {
        setWaitlistStatus("none");
        setStopped(true);
        return;
      }
      if (
        action === "submit" &&
        exact &&
        response.status === 409 &&
        result?.code === "listing_available"
      ) {
        setListingAvailable(true);
        return;
      }
      if (action === "submit" && response.ok) {
        if (exact) {
          const status = readWaitlistStatus(result);
          if (status === "waiting" || status === "confirmation_needed") {
            setWaitlistStatus(status);
            return;
          }
        } else {
          const receipt = readSearchAlertReceipt(result);
          if (receipt) {
            setSimilarReceipt(receipt);
            return;
          }
        }
      }
      setError(
        response.status < 500 && typeof result?.error === "string"
          ? result.error
          : action === "stop"
            ? "We couldn’t stop this alert. Try again."
            : "We couldn’t confirm this alert. Try again.",
      );
    } catch {
      if (actionRequest.current === request)
        setError(
          action === "stop"
            ? "We couldn’t stop this alert. Try again."
            : "We couldn’t confirm this alert. Try again.",
        );
    } finally {
      window.clearTimeout(timeout);
      if (actionRequest.current === request) {
        actionRequest.current = null;
        setPending(null);
      }
    }
  }

  const title = canFollowListing
    ? "Get a rental alert"
    : "Get similar rental alerts";
  const submitLabel = !exact
    ? "Get similar alerts"
    : waitlistStatus === "confirmation_needed"
      ? "Request another link"
      : waitlistStatus === "notified"
        ? "Notify me again"
        : "Notify me";

  return (
    <div className="fixed inset-0 z-[120] flex items-end justify-center sm:items-center sm:p-6">
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-black/50"
        onClick={onClose}
      />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={summaryId}
        onKeyDown={trapFocus}
        className="relative flex max-h-[92dvh] w-full max-w-md flex-col overflow-hidden rounded-t-2xl border border-gray-200 bg-white shadow-xl motion-safe:animate-fade-in-up sm:rounded-2xl"
      >
        <header className="flex shrink-0 items-start gap-3 border-b border-gray-200 px-5 py-4">
          <div className="min-w-0 flex-1">
            <h2
              ref={titleRef}
              id={titleId}
              tabIndex={-1}
              className="text-lg font-semibold text-gray-950 outline-none"
            >
              {title}
            </h2>
            <p
              id={summaryId}
              className="mt-1 break-words text-sm text-gray-600"
            >
              {listing.title}
            </p>
          </div>
          <button
            type="button"
            aria-label="Close rental alerts"
            onClick={onClose}
            className={`grid size-11 shrink-0 place-items-center rounded-md text-gray-700 hover:bg-gray-50 ${focusClass}`}
          >
            <X aria-hidden="true" size={20} />
          </button>
        </header>
        <div className="space-y-4 overflow-y-auto px-5 pt-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
          {canFollowListing && (
            <div
              className="grid grid-cols-2 gap-2"
              role="group"
              aria-label="Alert type"
            >
              <button
                type="button"
                aria-pressed={exact}
                disabled={pending !== null}
                onClick={() => changeMode("same")}
                className={`${secondaryClass} aria-pressed:border-brand-700 aria-pressed:text-brand-800`}
              >
                This rental
              </button>
              <button
                type="button"
                aria-pressed={!exact}
                disabled={pending !== null}
                onClick={() => changeMode("similar")}
                className={`${secondaryClass} aria-pressed:border-brand-700 aria-pressed:text-brand-800`}
              >
                Similar rentals
              </button>
            </div>
          )}

          {exact && listingAvailable ? (
            <div className="space-y-3">
              <div role="status">
                <h3
                  ref={noticeRef}
                  tabIndex={-1}
                  className="font-semibold text-gray-950 outline-none"
                >
                  This rental is available again
                </h3>
                <p className="mt-1 text-sm leading-relaxed text-gray-600">
                  Open the listing to see the latest details.
                </p>
              </div>
              <a
                className={`inline-flex items-center justify-center ${primaryClass}`}
                href={`/listings/${listing.id}`}
              >
                View listing
              </a>
            </div>
          ) : exactNotice ? (
            <div role="status" className="flex items-start gap-2.5">
              {waitlistStatus === "waiting" ? (
                <Check
                  aria-hidden="true"
                  size={18}
                  className="mt-0.5 shrink-0 text-brand-800"
                />
              ) : (
                <Mail
                  aria-hidden="true"
                  size={18}
                  className="mt-0.5 shrink-0 text-gray-600"
                />
              )}
              <div>
                <h3
                  ref={noticeRef}
                  tabIndex={-1}
                  className="font-semibold text-gray-950 outline-none"
                >
                  {exactNotice.title}
                </h3>
                <p className="mt-1 text-sm leading-relaxed text-gray-600">
                  {exactNotice.detail}
                </p>
              </div>
            </div>
          ) : !exact && similarReceipt ? (
            <div role="status">
              <h3
                ref={noticeRef}
                tabIndex={-1}
                className="font-semibold text-gray-950 outline-none"
              >
                {similarReceipt.confirmationRequired
                  ? "Check your email"
                  : "Similar rental alert on"}
              </h3>
              <p className="mt-1 text-sm leading-relaxed text-gray-600">
                {similarReceipt.confirmationRequired
                  ? "Use the link in your email to confirm alerts for similar rentals."
                  : "We’ll let you know when matching rentals are listed."}
              </p>
            </div>
          ) : (
            <p className="text-sm leading-relaxed text-gray-600">
              {exact
                ? "Get one email if this listing goes back on the market."
                : listing.area
                  ? `Get an email when similar rentals are listed in ${listing.area}.`
                  : "Get an email when similar rentals are listed."}
            </p>
          )}

          {exact && stopped && (
            <div role="status">
              <h3
                ref={noticeRef}
                tabIndex={-1}
                className="text-sm text-brand-800 outline-none"
              >
                Availability alert stopped.
              </h3>
            </div>
          )}

          {showForm && (
            <form
              className="space-y-4"
              onSubmit={submit}
              aria-busy={pending === "submit"}
            >
              <div>
                <label
                  htmlFor={emailId}
                  className="block text-sm font-medium text-gray-800"
                >
                  Email address
                </label>
                <input
                  id={emailId}
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  value={email}
                  maxLength={254}
                  required
                  disabled={pending !== null}
                  onChange={(event) => setEmail(event.target.value)}
                  className={`mt-1.5 min-h-12 w-full rounded-md border border-gray-300 bg-white px-3 text-base text-gray-950 disabled:opacity-60 ${focusClass}`}
                  placeholder="name@example.com"
                />
              </div>
              <button
                type="submit"
                className={`flex w-full items-center justify-center gap-2 ${primaryClass}`}
                disabled={pending !== null}
              >
                <Bell aria-hidden="true" size={17} />
                {pending === "submit" ? "Saving…" : submitLabel}
              </button>
            </form>
          )}

          {canStop && (
            <button
              type="button"
              disabled={pending !== null}
              onClick={() => void send("stop")}
              className={secondaryClass}
            >
              {pending === "stop" ? "Stopping…" : "Stop alert"}
            </button>
          )}
          {error && (
            <p
              ref={errorRef}
              tabIndex={-1}
              role="alert"
              className="text-sm leading-relaxed text-red-700 outline-none"
            >
              {error}
            </p>
          )}
          {exact &&
            !isAuthenticated &&
            waitlistStatus === "confirmation_needed" &&
            !listingAvailable && (
              <p className="text-xs leading-relaxed text-gray-600">
                The email includes a link to stop this alert.
              </p>
            )}
        </div>
      </div>
    </div>
  );
}

export default UnavailableListingModal;
