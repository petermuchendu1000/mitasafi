"use client";

import { useRef, useState } from "react";
import { Bell, Check, Loader2 } from "lucide-react";
import { SearchAlertModal } from "@/components/listings/SearchAlertModal";
import { useToast } from "@/components/ui";
import { cn } from "@/lib/utils";
import { useLocalStore } from "@/lib/browser-storage/useLocalStore";
import {
  canonicalSearchHash,
  type SearchCriteria,
} from "@/lib/search/criteria-hash";
import { savedAlertCache } from "@/lib/search/saved-alert-cache";
import {
  readSearchAlertReceipt,
  type SearchAlertReceipt,
} from "@/lib/search-alerts/view";

interface SaveSearchButtonProps {
  searchCriteria: SearchCriteria;
  isAuthenticated?: boolean;
  userId?: string;
  userEmail?: string;
  userPhone?: string;
  variant?: "default" | "compact" | "banner";
  className?: string;
  buttonText?: string;
  source?:
    | "manual"
    | "no_results"
    | "unavailable_listing"
    | "similar_search"
    | "find_my_home";
}

function formatCriteriaLabel(criteria: SearchCriteria): string {
  const parts: string[] = [];
  if (criteria.bedroomsMin === 0 && criteria.bedroomsMax === 0)
    parts.push("Studios");
  else if (criteria.bedroomsMin !== undefined)
    parts.push(
      `${criteria.bedroomsMin}${criteria.bedroomsMin === criteria.bedroomsMax ? "" : "+"} bed`,
    );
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

export function SaveSearchButton({
  searchCriteria,
  isAuthenticated = false,
  userId,
  userEmail,
  userPhone,
  variant = "default",
  className,
  buttonText = "Notify Me",
  source = "manual",
}: SaveSearchButtonProps) {
  const { success, error } = useToast();
  const isSale = searchCriteria.intent === "sale";
  const noun = isSale ? "properties for sale" : "rentals";
  const [modalOpen, setModalOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [requestError, setRequestError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<SearchAlertReceipt | null>(null);
  const requestInFlight = useRef(false);
  const saved = useLocalStore(savedAlertCache);
  const criteria = canonicalSearchHash(searchCriteria);
  const accountSaved = Boolean(
    isAuthenticated &&
    userId &&
    saved.some((hint) => hint.userId === userId && hint.criteria === criteria),
  );
  const isSaved =
    accountSaved || Boolean(receipt?.verified && !receipt.confirmationRequired);
  const confirmationPending = receipt?.confirmationRequired;

  function record(next: SearchAlertReceipt) {
    setRequestError(null);
    setReceipt(next);
    if (
      next.verified &&
      !next.confirmationRequired &&
      next.alert_id &&
      isAuthenticated &&
      userId
    ) {
      const current = savedAlertCache.read();
      if (
        !current.some(
          (hint) =>
            hint.userId === userId &&
            hint.alertId === next.alert_id &&
            hint.criteria === criteria,
        )
      ) {
        savedAlertCache.write([
          ...current,
          { userId, alertId: next.alert_id, criteria },
        ]);
      }
    }
  }

  async function start() {
    if (requestInFlight.current) return;
    if (!isAuthenticated || !userEmail || userPhone || confirmationPending) {
      setRequestError(null);
      setModalOpen(true);
      return;
    }
    requestInFlight.current = true;
    setPending(true);
    setRequestError(null);
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 15_000);
    try {
      const response = await fetch("/api/search-alerts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          intent: searchCriteria.intent ?? "rent",
          email: userEmail,
          name: formatCriteriaLabel(searchCriteria).slice(0, 100),
          frequency: "instant",
          notify_email: true,
          notify_sms: false,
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
      const data = await response.json().catch(() => null) as { error?: unknown } | null;
      if (!response.ok) {
        const message =
          response.status < 500 && typeof data?.error === "string"
            ? data.error
            : "We couldn’t confirm the alert. Try again in a moment.";
        setRequestError(message);
        error(message);
        setModalOpen(true);
        return;
      }
      const next = readSearchAlertReceipt(data);
      if (!next) throw new Error();
      record(next);
      success(
        next.confirmationRequired
          ? next.confirmationSent
            ? "Check your email to confirm this alert."
            : "This alert still needs email confirmation."
          : next.verified
            ? `${isSale ? "Property sale" : "Rental"} alert active.`
            : `${isSale ? "Property sale" : "Rental"} alert saved.`,
      );
    } catch {
      const message = "We couldn’t confirm the alert. Check your connection and try again.";
      setRequestError(message);
      error(message);
      setModalOpen(true);
    } finally {
      window.clearTimeout(timeout);
      requestInFlight.current = false;
      setPending(false);
    }
  }

  const button = (
    <button
      type="button"
      onClick={() => void start()}
      disabled={pending || isSaved}
      className={cn(
        "inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-md text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700",
        variant === "compact"
          ? "text-gray-700 hover:text-brand-800"
          : "px-4 py-2",
        variant !== "compact" && !isSaved && "action-primary",
        isSaved && "text-brand-700",
        pending && "opacity-60",
        variant !== "banner" && className,
      )}
    >
      {pending ? (
        <Loader2 className="size-4 animate-spin" aria-hidden="true" />
      ) : isSaved ? (
        <Check size={16} aria-hidden="true" />
      ) : (
        <Bell size={16} aria-hidden="true" />
      )}
      {pending
        ? "Saving…"
        : isSaved
          ? "Alert saved"
          : confirmationPending
            ? "Confirm email"
            : buttonText}
    </button>
  );

  return (
    <>
      {variant === "banner" ? (
        <div
          className={cn(
            "flex flex-wrap items-center justify-between gap-3 rounded-lg border border-gray-200 p-3",
            className,
          )}
        >
          <span className="text-sm text-gray-700">
            Get notified when new {noun} match this search.
          </span>
          {button}
        </div>
      ) : (
        button
      )}
      <SearchAlertModal
        isOpen={modalOpen}
        onClose={() => {
          setModalOpen(false);
          setRequestError(null);
        }}
        onSuccess={record}
        searchCriteria={searchCriteria}
        isAuthenticated={isAuthenticated}
        userEmail={userEmail}
        initialError={requestError}
        source={source}
      />
    </>
  );
}

export default SaveSearchButton;
