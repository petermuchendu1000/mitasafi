"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, ArrowRight, Loader2 } from "lucide-react";
import { createBookingRequest } from "@/app/services/provider/[id]/request/actions";
import { LocationPicker, type LocationData, type SavedLocation } from "@/components/booking/LocationPicker";
import type { getServiceListingPrice } from "@/lib/services/listing-price";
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

export function BookingRequestForm({ service, provider, savedLocations, dateToday }: BookingRequestFormProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const submitting = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const errorMessage = useRef<HTMLParagraphElement>(null);
  const [step, setStep] = useState(0);
  const [returnToReview, setReturnToReview] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const [location, setLocation] = useState<LocationData>({
    addressLine1: "", addressLine2: "", area: "", city: "",
    accessNotes: "", locationType: "", saveLocation: false, locationLabel: "",
  });
  const [scheduledDate, setScheduledDate] = useState("");
  const [scheduledTime, setScheduledTime] = useState("");
  const [timing, setTiming] = useState<"date" | "flexible" | "emergency">("date");
  const [customerNotes, setCustomerNotes] = useState("");

  const current = steps[step];
  const isReview = current.id === "review";
  const isQuote = service.pricing.type === "quote_only";

  function showStep(next: number, editing = false) {
    setError(null);
    setReturnToReview(editing);
    setStep(next);
    requestAnimationFrame(() => {
      heading.current?.focus({ preventScroll: true });
      heading.current?.scrollIntoView({ block: "start" });
    });
  }

  function showError(message: string) {
    setError(message);
    requestAnimationFrame(() => errorMessage.current?.focus());
  }

  function getScheduledStart() {
    if (timing !== "date" || !scheduledDate) return undefined;
    // Requests use East Africa Time even when the customer's device uses another time zone.
    const localTime = new Date(scheduledDate + "T" + (scheduledTime || "09:00") + ":00+03:00");
    return Number.isNaN(localTime.getTime()) ? undefined : localTime.toISOString();
  }

  function goNext() {
    if (current.id === "location" && !location.locationId && (!location.addressLine1.trim() || !location.city.trim())) {
      showError("Choose a saved address, or enter an address and town.");
      return;
    }
    if (current.id === "schedule" && timing === "date") {
      const scheduleError = validateScheduledStart(getScheduledStart());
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
    const scheduleError = timing === "date" ? validateScheduledStart(scheduledStart) : null;
    if (scheduleError) {
      showError(scheduleError);
      return;
    }

    submitting.current = true;
    setError(null);
    startTransition(async () => {
      try {
        const result = await createBookingRequest({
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
        showError(result.error ?? "Your request could not be sent. Try again.");
      } catch {
        setUnconfirmed(true);
        showError("We couldn’t confirm that your request was sent.");
        return;
      }

      submitting.current = false;
    });
  }

  const address = [location.addressLine1, location.addressLine2, location.area, location.city]
    .filter(Boolean).join(", ");
  const scheduledStart = getScheduledStart();
  const scheduleLabel = timing === "emergency" ? "Urgent request"
    : timing === "flexible" ? "Flexible. The provider can suggest a time."
      : scheduledStart ? scheduleFormatter.format(new Date(scheduledStart)) + " EAT" : "No date selected";
  const reviewRows = [
    { label: "Location", value: address, note: location.accessNotes },
    { label: "Schedule", value: scheduleLabel },
    { label: "Job details", value: customerNotes.trim() || "No notes added" },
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
                ? <>We couldn’t confirm that your request was sent. <Link href="/dashboard/bookings">Check your bookings</Link> before trying again.</>
                : error}
            </p>
          )}

          {current.id === "location" && (
            <p className={styles.hint}>Choose a saved address or enter where the work will happen.</p>
          )}

          {current.id === "schedule" && (
            <>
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
            </>
          )}

          {current.id === "details" && (
            <div className={styles.notes}>
              <label htmlFor="request-notes">Job details <span>(optional)</span></label>
              <textarea id="request-notes" rows={5} maxLength={500} value={customerNotes}
                onChange={(event) => setCustomerNotes(event.target.value)} aria-describedby="notes-help" />
              <p id="notes-help" className={styles.hint}>Describe the work and mention anything that might affect the time or price.</p>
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
                    <button type="button" aria-label={"Edit " + row.label.toLowerCase()} disabled={isPending} onClick={() => showStep(index, true)}>Edit</button>
                  </div>
                ))}
              </dl>
              <p className={styles.hint}>
                {isQuote ? "The provider can send a quote for you to review." : "The provider will review your request before confirming."} No payment is taken here.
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
            <button type="button" className={styles.back} onClick={() => showStep(returnToReview ? steps.length - 1 : step - 1)} disabled={isPending}>
              <ArrowLeft size={17} aria-hidden="true" /> Back
            </button>
          )}
          <button type="button" className={styles.primary} onClick={isReview ? handleSubmit : goNext} disabled={isPending || (isReview && unconfirmed)}>
            {isPending ? <><Loader2 size={17} className={styles.spinner} aria-hidden="true" /> Sending…</>
              : isReview ? "Send request"
                : <>{returnToReview ? "Back to review" : "Continue"} <ArrowRight size={17} aria-hidden="true" /></>}
          </button>
        </div>
      </div>
    </div>
  );
}
