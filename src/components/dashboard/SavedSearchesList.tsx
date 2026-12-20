"use client";

import { useRef, useState } from "react";
import {
  ArrowUpRight,
  Bell,
  Clock3,
  Mail,
  MapPin,
  Pause,
  Play,
  Smartphone,
  Trash2,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { SavedSearch } from "@/lib/search-alerts/view";
import { places } from "@/lib/site/places";
import { forgetSavedSearch } from "@/lib/search/saved-alert-cache";

const amount = new Intl.NumberFormat("en-KE", { maximumFractionDigits: 0 });
const sentDate = new Intl.DateTimeFormat("en-KE", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZone: "Africa/Nairobi",
});
const focusClass =
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700";
const action = `inline-flex min-h-11 items-center gap-2 rounded-md px-2.5 py-2 text-sm font-semibold text-gray-800 hover:bg-gray-50 disabled:opacity-50 ${focusClass}`;

function cleanList(values: string[] | null) {
  return values?.map((value) => value.trim()).filter(Boolean) ?? [];
}

function browseHref(search: SavedSearch) {
  const params = new URLSearchParams();
  if (search.intent === "sale") params.set("intent", "sale");
  const areas = cleanList(search.areas);
  if (search.browse_filters) {
    const { area, location, currency, residential } = search.browse_filters;
    if (area) params.set("area", area);
    if (location) params.set("location", location);
    if (currency) params.set("currency", currency);
    if (residential) params.set("residential", "1");
  } else if (areas.length === 1) {
    params.set("area", areas[0]);
  } else if (areas.length > 1) {
    const names = new Set(areas.map((area) => area.toLowerCase()));
    const place = places.find(
      (place) =>
        place.areas.length === names.size &&
        place.areas.every((area) => names.has(area.toLowerCase())),
    );
    if (place) params.set("location", place.slug);
  }
  const propertyTypes = cleanList(search.property_types);
  if (propertyTypes.length === 1) params.set("type", propertyTypes[0]);
  if (
    search.bedrooms_min !== null &&
    search.bedrooms_min === search.bedrooms_max
  ) {
    params.set("bedrooms", String(search.bedrooms_min));
  } else if (search.bedrooms_min !== null && search.bedrooms_min > 0) {
    params.set("beds", String(search.bedrooms_min));
  }
  if (search.price_min !== null)
    params.set("minPrice", String(search.price_min));
  if (search.price_max !== null)
    params.set("maxPrice", String(search.price_max));
  if (search.verified_only) params.set("verified", "true");
  if (search.available_now) params.set("available", "true");
  if (search.has_tour) params.set("tour", "true");
  if (search.search_query) params.set("q", search.search_query);
  const query = params.toString();
  return `/properties${query ? `?${query}` : ""}`;
}

function criteriaLabels(search: SavedSearch) {
  const price = (value: number) => `KES ${amount.format(value)}`;
  const labels = cleanList(search.property_types).map((type) =>
    type.replace(/[_-]/g, " "),
  );
  const {
    bedrooms_min: minBed,
    bedrooms_max: maxBed,
    price_min: minPrice,
    price_max: maxPrice,
  } = search;
  if (minBed === 0 && maxBed === 0) labels.push("Studio");
  else if (minBed !== null && maxBed !== null) {
    labels.push(
      minBed === maxBed ? `${minBed} bed` : `${minBed}–${maxBed} beds`,
    );
  } else if (minBed !== null) labels.push(`${minBed}+ beds`);
  else if (maxBed !== null) labels.push(`Up to ${maxBed} beds`);
  const priceSuffix = search.intent === "sale" ? "" : " / mo";
  if (minPrice !== null && maxPrice !== null)
    labels.push(`${price(minPrice)}–${price(maxPrice)}${priceSuffix}`);
  else if (minPrice !== null)
    labels.push(`From ${price(minPrice)}${priceSuffix}`);
  else if (maxPrice !== null)
    labels.push(`Up to ${price(maxPrice)}${priceSuffix}`);
  if (search.verified_only) labels.push("Verified only");
  if (search.available_now) labels.push("Available now");
  if (search.has_tour) labels.push("Video tour");
  return labels;
}

export function SavedSearchesList({
  searches,
  smsAvailable,
}: {
  searches: SavedSearch[];
  smsAvailable: boolean;
}) {
  const [removed, setRemoved] = useState<string[]>([]);
  const [notice, setNotice] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  const visible = searches.filter((search) => !removed.includes(search.id));

  function remove(search: SavedSearch) {
    setRemoved((previous) => [...previous, search.id]);
    setNotice("Saved search deleted.");
    forgetSavedSearch(search.id);
    listRef.current?.focus();
  }

  return (
    <div ref={listRef} tabIndex={-1} className="space-y-4 outline-none">
      <p
        role="status"
        className={notice ? "text-sm text-brand-800" : "sr-only"}
      >
        {notice}
      </p>
      {visible.length === 0 ? (
        <div className="space-y-3 rounded-xl border border-gray-200 bg-white p-6 sm:p-8">
          <Bell className="size-6 text-brand-700" aria-hidden="true" />
          <h2 className="text-lg font-semibold text-gray-900">
            No saved searches yet
          </h2>
          <p className="text-sm leading-relaxed text-gray-600">
            Browse homes and choose Get alerts on a search you want to follow.
          </p>
          <Link href="/find-my-home" className={action}>
            Find a home <ArrowUpRight size={16} aria-hidden="true" />
          </Link>
        </div>
      ) : (
        visible.map((search) => (
          <SearchCard
            key={search.id}
            search={search}
            smsAvailable={smsAvailable}
            onRemoved={remove}
          />
        ))
      )}
    </div>
  );
}

function SearchCard({
  search,
  smsAvailable,
  onRemoved,
}: {
  search: SavedSearch;
  smsAvailable: boolean;
  onRemoved: (search: SavedSearch) => void;
}) {
  const router = useRouter();
  const [override, setOverride] = useState<{
    from: boolean;
    to: boolean;
  } | null>(null);
  const [askingDelete, setAskingDelete] = useState(false);
  const [busy, setBusy] = useState<"toggle" | "delete" | "resend" | null>(null);
  const [message, setMessage] = useState<{
    text: string;
    error?: boolean;
  } | null>(null);
  const activeRequest = useRef(false);
  const deleteButton = useRef<HTMLButtonElement>(null);
  const serverActive = search.is_active === true;
  const active = override?.from === serverActive ? override.to : serverActive;
  const emailPending = Boolean(
    search.notify_email && search.email && !search.email_confirmed_at,
  );
  const emailReady = Boolean(
    search.notify_email &&
    search.email_confirmed_at &&
    !search.email_delivery_needs_review,
  );
  const smsReady = Boolean(
    search.notify_sms &&
    search.sms_confirmed_at &&
    smsAvailable &&
    !search.sms_delivery_needs_review,
  );
  const stateLabel = !active
    ? "Paused"
    : emailReady || smsReady
      ? "Active"
      : emailPending
        ? "Confirmation needed"
        : "Delivery unavailable";
  const places = cleanList(search.areas);
  const labels = criteriaLabels(search);
  const sent = search.last_sent_at ? new Date(search.last_sent_at) : null;
  const name =
    search.name?.trim() ||
    (search.intent === "sale"
      ? places.length === 1
        ? `Homes for sale in ${places[0]}`
        : "Property sale alert"
      : places.length === 1
        ? `Rentals in ${places[0]}`
        : "Rental alert");

  async function act(operation: "toggle" | "delete" | "resend") {
    if (activeRequest.current) return;
    activeRequest.current = true;
    setBusy(operation);
    setMessage(null);
    const next = !active;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 15_000);
    try {
      const response = await fetch(
        `/api/search-alerts?${new URLSearchParams({ id: search.id })}`,
        {
          method: operation === "delete" ? "DELETE" : "PATCH",
          ...(operation !== "delete" && {
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(
              operation === "resend"
                ? { resend_confirmation: true }
                : { is_active: next },
            ),
          }),
          signal: controller.signal,
        },
      );
      if (response.status === 401)
        throw new Error("Sign in again to manage this search.");
      if (response.status === 429)
        throw new Error("Wait a little before requesting another email.");
      if (!response.ok)
        throw new Error("We couldn’t update this search. Please try again.");
      if (operation === "delete") {
        if (response.status !== 204)
          throw new Error("We couldn’t confirm deletion. Please try again.");
        onRemoved(search);
      } else {
        const data = await response.json();
        if (operation === "resend") {
          if (data?.confirmationRequired !== true)
            throw new Error(
              "We couldn’t confirm the email request. Please try again.",
            );
          setMessage({ text: "Check your inbox to confirm this alert." });
          return;
        }
        if (data?.alert?.id !== search.id || data?.alert?.is_active !== next)
          throw new Error("We couldn’t confirm the change. Please try again.");
        setOverride({ from: serverActive, to: next });
        setMessage({ text: next ? "Alert resumed." : "Alert paused." });
      }
      router.refresh();
    } catch (error) {
      setMessage({
        error: true,
        text:
          error instanceof Error && error.name === "Error"
            ? error.message
            : "We couldn’t confirm the change. Please try again.",
      });
    } finally {
      window.clearTimeout(timeout);
      activeRequest.current = false;
      setBusy(null);
    }
  }

  return (
    <article
      className="space-y-4 rounded-xl border border-gray-200 bg-white p-4 sm:p-5"
      aria-busy={Boolean(busy)}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h2 className="min-w-0 break-words text-base font-semibold text-gray-950">
          {name}
        </h2>
        <span
          className={`text-sm font-medium ${stateLabel === "Active" ? "text-brand-800" : "text-gray-600"}`}
        >
          {stateLabel}
        </span>
      </div>
      <div className="space-y-2 text-sm text-gray-700">
        {places.length > 0 && (
          <p className="flex items-start gap-2">
            <MapPin size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span className="min-w-0 break-words">{places.join(", ")}</span>
          </p>
        )}
        {labels.length > 0 && (
          <p className="break-words capitalize">{labels.join(" · ")}</p>
        )}
        {search.search_query && (
          <p className="break-words">Keywords “{search.search_query}”</p>
        )}
        <p className="flex flex-wrap items-center gap-x-4 gap-y-2">
          {search.notify_email && (
            <span className="inline-flex items-center gap-1.5">
              <Mail size={15} aria-hidden="true" />
              {search.email_delivery_needs_review
                ? "Email needs review"
                : emailPending
                  ? "Confirm email"
                  : "Email"}
            </span>
          )}
          {search.notify_sms && (
            <span className="inline-flex items-center gap-1.5">
              <Smartphone size={15} aria-hidden="true" />
              {search.sms_delivery_needs_review
                ? "Text delivery needs review"
                : !search.sms_confirmed_at
                  ? "Verified phone needed"
                  : !smsAvailable
                    ? "Text alerts unavailable"
                    : "Text message"}
            </span>
          )}
          <span>
            {search.frequency === "instant"
              ? "Hourly"
              : search.frequency === "weekly"
                ? "Weekly"
                : "Daily"}
          </span>
        </p>
        {sent && Number.isFinite(sent.valueOf()) && (
          <p className="flex items-center gap-2">
            <Clock3 size={15} aria-hidden="true" />
            Last sent{" "}
            <time dateTime={sent.toISOString()}>{sentDate.format(sent)}</time>
          </p>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-1 border-t border-gray-100 pt-2">
        <Link href={browseHref(search)} className={`${action} text-brand-700`}>
          {search.intent === "sale" ? "View sale results" : "View rentals"}{" "}
          <ArrowUpRight size={15} aria-hidden="true" />
        </Link>
        <button
          type="button"
          className={action}
          disabled={Boolean(busy) || askingDelete}
          onClick={() => void act("toggle")}
        >
          {active ? (
            <Pause size={15} aria-hidden="true" />
          ) : (
            <Play size={15} aria-hidden="true" />
          )}
          {busy === "toggle" ? "Saving…" : active ? "Pause" : "Resume"}
        </button>
        <button
          ref={deleteButton}
          type="button"
          className={`${action} text-red-700`}
          disabled={Boolean(busy) || askingDelete}
          onClick={() => {
            setMessage(null);
            setAskingDelete(true);
          }}
        >
          <Trash2 size={15} aria-hidden="true" />
          Delete
        </button>
        {emailPending && active && (
          <button
            type="button"
            className={`${action} text-brand-700`}
            disabled={Boolean(busy) || askingDelete}
            onClick={() => void act("resend")}
          >
            {busy === "resend" ? "Requesting…" : "Resend confirmation"}
          </button>
        )}
      </div>
      {askingDelete && (
        <div
          role="group"
          aria-label="Confirm deletion"
          className="space-y-2 rounded-md border border-gray-200 p-3"
        >
          <p className="text-sm text-gray-800">
            Delete this saved search and stop its alerts?
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={action}
              disabled={Boolean(busy)}
              onClick={() => {
                setAskingDelete(false);
                queueMicrotask(() => deleteButton.current?.focus());
              }}
            >
              Keep search
            </button>
            <button
              type="button"
              className={`${action} text-red-700`}
              disabled={Boolean(busy)}
              onClick={() => void act("delete")}
            >
              {busy === "delete" ? "Deleting…" : "Delete search"}
            </button>
          </div>
        </div>
      )}
      {message && (
        <p
          role={message.error ? "alert" : "status"}
          className={`text-sm ${message.error ? "text-red-700" : "text-brand-800"}`}
        >
          {message.text}
        </p>
      )}
    </article>
  );
}

export default SavedSearchesList;
