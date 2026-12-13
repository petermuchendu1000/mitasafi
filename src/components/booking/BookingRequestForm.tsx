"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, ArrowRight, Loader2 } from "lucide-react";
import { createBookingRequest, createWeeklyLaundryRequest } from "@/app/services/provider/[id]/request/actions";
import { LocationPicker, type LocationData, type SavedLocation } from "@/components/booking/LocationPicker";
import type { getServiceListingPrice } from "@/lib/services/listing-price";
import { parseVisitTime } from "@/lib/booking-time";
import {
  formatWeeklyLaundryWindow, weeklyLaundryPath, weeklyLaundryQuantitySchema, weeklyLaundryVisitRange,
  weeklyLaundryWindow, weeklyLaundryWindowError,
} from "@/lib/booking/weekly-laundry";
import { LaundryWindowFields, type WindowFields } from "./LaundryWindowFields";
import styles from "./BookingRequestForm.module.css";

export interface ServiceInfo {
  providerServiceId: string;
  name: string;
  pricing: ReturnType<typeof getServiceListingPrice>;
}

export interface ProviderInfo {
  id: string;
  businessName: string;
  isEmergencyAvailable: boolean;
}

interface BookingRequestFormProps {
  service: ServiceInfo;
  provider: ProviderInfo;
  savedLocations: SavedLocation[];
  dateToday: string;
  weeklyLaundryAvailable?: boolean;
  weeklyLaundryNoticeHours?: number;
}

const steps = [
  { id: "location", label: "Location", heading: "Where do you need the service?" },
  { id: "schedule", label: "Schedule", heading: "When do you need it?" },
  { id: "details", label: "Details", heading: "What should the provider know?" },
  { id: "review", label: "Review", heading: "Review your request" },
] as const;

const scheduleFormatter = new Intl.DateTimeFormat("en-KE", {
  timeZone: "Africa/Nairobi", weekday: "short", day: "numeric", month: "short", year: "numeric",
  hour: "numeric", minute: "2-digit", hour12: true,
});

function validateScheduledStart(start: string | undefined) {
  if (!start) return "Choose a preferred date or select Flexible.";
  if (new Date(start).getTime() < Date.now()) {
    return "Choose a future date and time, or select Flexible.";
  }
  return null;
}

const emptyWindow: WindowFields = { date: "", start: "", end: "" };

function weeklyScheduleError(
  window: ReturnType<typeof weeklyLaundryWindow>,
  noticeHours: number,
  checkingExisting = false,
) {
  if (!window) return "Enter the dates and times for both windows.";
  return weeklyLaundryWindowError(window, checkingExisting ? undefined : Date.now(), noticeHours);
}

export function BookingRequestForm({
  service, provider, savedLocations, dateToday, weeklyLaundryAvailable = false, weeklyLaundryNoticeHours = 24,
}: BookingRequestFormProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const submitting = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const focusStep = useRef(false);
  const errorMessage = useRef<HTMLParagraphElement>(null);
  const [step, setStep] = useState(0);
  const [returnToReview, setReturnToReview] = useState(false);
  const [error, setError] = useState<{ text: string } | null>(null);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const [location, setLocation] = useState<LocationData>({
    addressLine1: "", addressLine2: "", area: "", city: "",
    accessNotes: "", locationType: "", saveLocation: false, locationLabel: "",
  });
  const [scheduledDate, setScheduledDate] = useState("");
  const [scheduledTime, setScheduledTime] = useState("");
  const [timing, setTiming] = useState<"date" | "flexible" | "emergency">("date");
  const [customerNotes, setCustomerNotes] = useState("");
  const [weekly, setWeekly] = useState(false);
  const [occurrences, setOccurrences] = useState(2);
  const [pickup, setPickup] = useState(emptyWindow);
  const [dropoff, setDropoff] = useState(emptyWindow);
  const [quantity, setQuantity] = useState("");
  const weeklyRequestKey = useRef<string | null>(null);

  useEffect(() => {
    if (!focusStep.current) return;
    focusStep.current = false;
    heading.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView({ block: "start" });
  }, [step]);

  useEffect(() => {
    if (error) errorMessage.current?.focus();
  }, [error]);

  const current = steps[step];
  const isReview = current.id === "review";
  const isQuote = service.pricing.type === "quote_only";

  function showStep(next: number, editing = false) {
    setError(null);
    setReturnToReview(editing);
    focusStep.current = true;
    setStep(next);
  }

  function showError(text: string) {
    setError({ text });
  }

  function getScheduledStart() {
    if (timing !== "date" || !scheduledDate) return undefined;
    return parseVisitTime(scheduledDate, scheduledTime || "09:00")?.toISOString();
  }

  function weeklyDetailsError() {
    if (!weeklyLaundryQuantitySchema.safeParse(Number(quantity)).success) {
      return "Enter an estimated laundry weight in kilograms.";
    }
    if (!customerNotes.trim()) return "Describe the laundry to collect.";
    return null;
  }

  function goNext() {
    if (current.id === "location" && !location.locationId && (!location.addressLine1.trim() || !location.city.trim())) {
      showError("Choose a saved address, or enter an address and town.");
      return;
    }
    if (weekly && current.id === "details") {
      const detailError = weeklyDetailsError();
      if (detailError) {
        showError(detailError);
        return;
      }
    }
    if (current.id === "schedule" && (weekly || timing === "date")) {
      const window = weeklyLaundryWindow(pickup, dropoff);
      const scheduleError = weekly
        ? weeklyScheduleError(window, weeklyLaundryNoticeHours)
        : validateScheduledStart(getScheduledStart());
      if (scheduleError) {
        showError(scheduleError);
        return;
      }
    }
    showStep(returnToReview ? steps.length - 1 : step + 1);
  }

  function handleSubmit() {
    if (isPending || submitting.current) return;
    const scheduledStart = getScheduledStart();
    const window = weekly ? weeklyLaundryWindow(pickup, dropoff) : null;
    const scheduleError = weekly
      ? weeklyScheduleError(window, weeklyLaundryNoticeHours, unconfirmed)
      : timing === "date" ? validateScheduledStart(scheduledStart) : null;
    if (scheduleError) {
      showError(scheduleError);
      return;
    }

    const detailError = weekly ? weeklyDetailsError() : null;
    if (detailError) {
      showError(detailError);
      return;
    }

    submitting.current = true;
    setError(null);
    startTransition(async () => {
      try {
        const result = window ? await createWeeklyLaundryRequest({
          providerServiceId: service.providerServiceId,
          requestKey: weeklyRequestKey.current ??= crypto.randomUUID(),
          ...(location.locationId ? { locationId: location.locationId } : {
            address: {
              addressLine1: location.addressLine1.trim(),
              addressLine2: location.addressLine2.trim() || undefined,
              area: location.area.trim() || undefined,
              city: location.city.trim(),
              accessNotes: location.accessNotes.trim() || undefined,
              locationType: location.locationType || undefined,
              saveLocation: location.saveLocation,
              locationLabel: location.locationLabel.trim() || undefined,
            },
          }),
          ...window,
          itemDescription: customerNotes.trim(),
          quantity: Number(quantity),
          occurrences,
          acknowledgedRisk: true,
        }) : await createBookingRequest({
          providerServiceId: service.providerServiceId,
          providerId: provider.id,
          locationId: location.locationId,
          addressLine1: location.addressLine1.trim() || undefined,
          addressLine2: location.addressLine2.trim() || undefined,
          area: location.area.trim() || undefined,
          city: location.city.trim() || undefined,
          accessNotes: location.accessNotes.trim() || undefined,
          locationType: location.locationType || undefined,
          saveLocation: location.saveLocation,
          locationLabel: location.locationLabel.trim() || undefined,
          scheduledStart,
          isFlexible: timing === "flexible",
          isEmergency: timing === "emergency",
          customerNotes: customerNotes.trim() || undefined,
        });

        if (result.success) {
          router.push("/bookings/" + result.bookingId + "/confirmation");
          return;
        }
        if (weekly && "restartRequired" in result && result.restartRequired) weeklyRequestKey.current = null;
        setUnconfirmed(weekly && "retrySafe" in result && result.retrySafe === true);
        showError(result.error ?? "Your request could not be sent. Try again.");
      } catch {
        setUnconfirmed(true);
        showError("We couldn’t confirm that your request was sent.");
      }
      submitting.current = false;
    });
  }

  const address = [location.addressLine1, location.addressLine2, location.area, location.city]
    .filter(Boolean).join(", ");
  const scheduledStart = getScheduledStart();
  const firstWindow = weekly ? weeklyLaundryWindow(pickup, dropoff) : null;
  const scheduleLabel = firstWindow
    ? "Pickup: " + formatWeeklyLaundryWindow(firstWindow.pickupStart, firstWindow.pickupEnd)
    : timing === "emergency" ? "Urgent request"
    : timing === "flexible" ? "Flexible. The provider can suggest a time."
      : scheduledStart ? scheduleFormatter.format(new Date(scheduledStart)) + " EAT" : "No date selected";
  const reviewRows = [
    { label: "Location", value: address, note: location.accessNotes },
    { label: "Schedule", value: scheduleLabel, note: firstWindow
      ? "Return: " + formatWeeklyLaundryWindow(firstWindow.returnStart, firstWindow.returnEnd)
      : undefined },
    { label: weekly ? "Laundry details" : "Job details", value: customerNotes.trim() || "No notes added",
      note: weekly ? "Estimated weight: " + quantity + " kg" : undefined },
  ];

  return (
    <div className={styles.flow}>
      <aside className={styles.summary} aria-label="Service summary">
        <p>{provider.businessName}</p>
        <h2>{service.name}</h2>
        <strong>{service.pricing.label}</strong>
      </aside>

      <div className={styles.form}>
        <div className={styles.progress}>
          <p>Step {step + 1} of {steps.length}</p>
          <ol aria-label="Request progress">
            {steps.map((item, index) => (
              <li key={item.id} aria-current={index === step ? "step" : undefined} data-reached={index <= step}>
                <span>{item.label}</span>
              </li>
            ))}
          </ol>
        </div>

        <section key={current.id} className={styles.step} aria-labelledby="request-step-title">
          <h2 id="request-step-title" ref={heading} tabIndex={-1}>{current.heading}</h2>
          {(error || unconfirmed) && (
            <p className={styles.error} ref={errorMessage} tabIndex={-1} role="alert">
              {unconfirmed
                ? weekly
                  ? <>We couldn’t confirm that your request was sent. Retry to check the same request, or <Link href={weeklyLaundryPath}>view weekly laundry</Link>.</>
                  : <>We couldn’t confirm that your request was sent. <Link href="/dashboard/bookings">Check your bookings</Link> before trying again.</>
                : error?.text}
            </p>
          )}

          {current.id === "location" && (
            <p className={styles.hint}>Choose a saved address or enter where the work will happen.</p>
          )}

          {current.id === "schedule" && (
            <>
              {weeklyLaundryAvailable && (
                <fieldset className={styles.options} onChange={() => setError(null)}>
                  <legend className={styles.label}>Request frequency</legend>
                  <label><input type="radio" name="request-frequency" checked={!weekly}
                    onChange={() => setWeekly(false)} /> One visit</label>
                  <label><input type="radio" name="request-frequency" checked={weekly}
                    onChange={() => setWeekly(true)} /> Weekly quote requests</label>
                </fieldset>
              )}
              {weekly ? (
                <div className={styles.laundryFields}>
                  <p className={styles.hint}>
                    Pickup must be at least {weeklyLaundryNoticeHours} hours ahead. Both windows use your selected address and East Africa Time.
                  </p>
                  <div className={styles.laundryNumber}>
                    <label htmlFor="weekly-laundry-visits">Total visits</label>
                    <select id="weekly-laundry-visits" value={occurrences} onChange={(event) => setOccurrences(Number(event.target.value))}>
                      {weeklyLaundryVisitRange.map((count) => <option key={count} value={count}>{count}</option>)}
                    </select>
                  </div>
                  <LaundryWindowFields name="Pickup" value={pickup} minDate={dateToday}
                    onChange={(value) => { setPickup(value); setError(null); }} />
                  <LaundryWindowFields name="Return" value={dropoff} minDate={pickup.date || dateToday}
                    onChange={(value) => { setDropoff(value); setError(null); }} />
                </div>
              ) : <>
              <fieldset className={styles.options} onChange={() => setError(null)}>
                <legend className={styles.label}>Timing</legend>
                <label><input type="radio" name="request-timing" checked={timing === "date"} onChange={() => setTiming("date")} /> Pick a date</label>
                <label><input type="radio" name="request-timing" checked={timing === "flexible"} onChange={() => setTiming("flexible")} /> Flexible</label>
                {provider.isEmergencyAvailable && (
                  <label><input type="radio" name="request-timing" checked={timing === "emergency"} onChange={() => setTiming("emergency")} /> Urgent request</label>
                )}
              </fieldset>
              {timing === "date" && (
                <>
                  <div className={styles.dateFields} onChange={() => setError(null)}>
                    <label>Preferred date
                      <input type="date" value={scheduledDate} min={dateToday} onChange={(event) => setScheduledDate(event.target.value)} />
                    </label>
                    <label>Preferred time <span>(optional)</span>
                      <input type="time" value={scheduledTime} onChange={(event) => setScheduledTime(event.target.value)} />
                    </label>
                  </div>
                  <p className={styles.hint}>East Africa Time. Leave the time blank to request 9:00 AM.</p>
                </>
              )}
              {timing === "flexible" && <p className={styles.hint}>The provider can suggest a time.</p>}
              {timing === "emergency" && <p className={styles.hint}>The provider will be notified that your request is urgent.</p>}
              </>}
            </>
          )}

          {current.id === "details" && (
            <div className={styles.notes}>
              {weekly && (
                <label className={styles.laundryNumber}>Estimated weight (kg)
                  <input type="number" inputMode="decimal" min="0.01" step="0.01" value={quantity}
                    onChange={(event) => { setQuantity(event.target.value); setError(null); }} />
                </label>
              )}
              <label htmlFor="request-notes">
                {weekly ? "Laundry to collect" : <>Job details <span>(optional)</span></>}
              </label>
              <textarea id="request-notes" rows={5} maxLength={500} value={customerNotes}
                onChange={(event) => { setCustomerNotes(event.target.value); setError(null); }} aria-describedby="notes-help" />
              <p id="notes-help" className={styles.hint}>{weekly
                ? "List what you are sending for wash and fold."
                : "Describe the work and mention anything that might affect the time or price."}</p>
              <p className={styles.count}>{customerNotes.length}/500</p>
            </div>
          )}

          {isReview && (
            <>
              <dl className={styles.review}>
                {reviewRows.map((row, index) => (
                  <div key={row.label}>
                    <div>
                      <dt>{row.label}</dt>
                      <dd>{row.value}</dd>
                      {row.note && <dd className={styles.hint}>{row.note}</dd>}
                    </div>
                    <button type="button" aria-label={"Edit " + row.label.toLowerCase()} disabled={isPending || unconfirmed} onClick={() => showStep(index, true)}>Edit</button>
                  </div>
                ))}
              </dl>
              <p className={styles.hint}>
                {weekly
                  ? "You’re requesting " + occurrences + " weekly visits in total. Each visit has a separate quote and payment you approve. You can pause future requests from My bookings."
                  : (isQuote ? "The provider can send a quote for you to review." : "The provider will review your request before confirming.") + " No payment is taken here."}
              </p>
            </>
          )}
        </section>

        <div hidden={current.id !== "location"}>
          <LocationPicker savedLocations={savedLocations} value={location} onChange={(address) => {
            setLocation(address);
            setError(null);
          }} />
        </div>

        <div className={styles.actions} aria-busy={isPending}>
          {step > 0 && (
            <button type="button" className={styles.back} onClick={() => showStep(returnToReview ? steps.length - 1 : step - 1)} disabled={isPending || unconfirmed}>
              <ArrowLeft size={17} aria-hidden="true" /> Back
            </button>
          )}
          <button type="button" className={styles.primary} onClick={isReview ? handleSubmit : goNext} disabled={isPending || (isReview && unconfirmed && !weekly)}>
            {isPending ? <><Loader2 size={17} className={styles.spinner} aria-hidden="true" /> Sending…</>
              : isReview ? weekly ? (unconfirmed ? "Check the same request" : "Start weekly quote requests") : "Send request"
                : <>{returnToReview ? "Back to review" : "Continue"} <ArrowRight size={17} aria-hidden="true" /></>}
          </button>
        </div>
      </div>
    </div>
  );
}
