"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, ArrowRight, Loader2 } from "lucide-react";
import { createCommercialLaundryRequest } from "@/app/services/provider/[id]/request/actions";
import {
  commercialLaundryCadenceLabels,
  commercialLaundryWindowError,
  type CommercialLaundryRequestInput,
} from "@/lib/services/commercial-laundry-model";
import {
  formatWeeklyLaundryWindow,
  weeklyLaundryQuantitySchema,
  weeklyLaundryWindow,
} from "@/lib/booking/weekly-laundry";
import { LaundryWindowFields, type WindowFields } from "./LaundryWindowFields";
import {
  LocationPicker,
  type LocationData,
  type SavedLocation,
} from "./LocationPicker";
import styles from "./BookingRequestForm.module.css";

const steps = [
  { id: "site", label: "Address", heading: "Business address" },
  { id: "batch", label: "Batch", heading: "What needs washing?" },
  { id: "schedule", label: "Schedule", heading: "Preferred pickup and return" },
  { id: "review", label: "Review", heading: "Review your quote request" },
] as const;

const emptyAddress: LocationData = {
  addressLine1: "",
  addressLine2: "",
  area: "",
  city: "",
  accessNotes: "",
  locationType: "",
  saveLocation: false,
  locationLabel: "",
};
const emptyWindow: WindowFields = { date: "", start: "", end: "" };
const quantityFormat = new Intl.NumberFormat("en-KE", {
  maximumFractionDigits: 2,
});

function scheduleError(
  windows: ReturnType<typeof weeklyLaundryWindow>,
  noticeHours: number,
) {
  return windows
    ? commercialLaundryWindowError(windows, Date.now(), noticeHours)
    : "Enter dates, start times, and end times for pickup and return.";
}

export function CommercialLaundryRequestForm({
  providerServiceId,
  serviceName,
  providerName,
  savedLocations,
  dateToday,
  noticeHours,
}: {
  providerServiceId: string;
  serviceName: string;
  providerName: string;
  savedLocations: SavedLocation[];
  dateToday: string;
  noticeHours: number;
}) {
  const router = useRouter();
  const submission = useRef<CommercialLaundryRequestInput | null>(null);
  const submitting = useRef(false);
  const focusStep = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const errorMessage = useRef<HTMLParagraphElement>(null);
  const [step, setStep] = useState(0);
  const [returnToReview, setReturnToReview] = useState(false);
  const [location, setLocation] = useState(emptyAddress);
  const [description, setDescription] = useState("");
  const [quantity, setQuantity] = useState("");
  const [quantityUnit, setQuantityUnit] =
    useState<CommercialLaundryRequestInput["quantityUnit"]>("kg");
  const [cadence, setCadence] =
    useState<CommercialLaundryRequestInput["cadence"]>("trial");
  const [pickup, setPickup] = useState(emptyWindow);
  const [dropoff, setDropoff] = useState(emptyWindow);
  const [error, setError] = useState<{ message: string } | null>(null);
  const [uncertain, setUncertain] = useState(false);
  const [pending, setPending] = useState(false);
  const [confirmationHref, setConfirmationHref] = useState<string | null>(null);

  useEffect(() => {
    if (!focusStep.current) return;
    focusStep.current = false;
    heading.current?.focus();
  }, [step]);

  useEffect(() => {
    if (error) errorMessage.current?.focus();
  }, [error]);

  const current = steps[step];
  const isReview = current.id === "review";
  const windows = weeklyLaundryWindow(pickup, dropoff);
  const estimatedQuantity = Number(quantity);

  function showStep(next: number, editing = false) {
    setError(null);
    setReturnToReview(editing);
    focusStep.current = true;
    setStep(next);
  }

  function stepError() {
    if (
      current.id === "site" &&
      !location.locationId &&
      (!location.addressLine1.trim() || !location.city.trim())
    ) {
      return "Choose a saved address or enter the business address and town.";
    }
    if (current.id === "batch") {
      if (!description.trim()) return "Describe what needs washing.";
      if (!weeklyLaundryQuantitySchema.safeParse(estimatedQuantity).success) {
        return "Enter a positive estimated quantity with up to two decimal places.";
      }
      if (quantityUnit === "pieces" && !Number.isInteger(estimatedQuantity)) {
        return "Enter a whole number of pieces.";
      }
    }
    return current.id === "schedule"
      ? scheduleError(windows, noticeHours)
      : null;
  }

  async function sendRequest() {
    if (submitting.current || confirmationHref) return;
    if (!submission.current) {
      const validationError = scheduleError(windows, noticeHours);
      if (!windows || validationError) {
        showStep(2, true);
        setError({
          message: validationError ?? "Check the pickup and return windows.",
        });
        return;
      }
      let requestKey: string;
      try {
        requestKey = crypto.randomUUID();
      } catch {
        setError({ message: "We couldn’t start your request. Try again." });
        return;
      }
      submission.current = {
        providerServiceId,
        requestKey,
        ...(location.locationId
          ? { locationId: location.locationId }
          : {
              newLocation: {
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
        description: description.trim(),
        cadence,
        quantity: estimatedQuantity,
        quantityUnit,
        ...windows,
      };
    }

    submitting.current = true;
    setPending(true);
    setError(null);

    let result: Awaited<ReturnType<typeof createCommercialLaundryRequest>>;
    try {
      result = await createCommercialLaundryRequest(submission.current);
    } catch {
      setUncertain(true);
      setError({ message: "We couldn’t confirm that your request was sent." });
      return;
    } finally {
      submitting.current = false;
      setPending(false);
    }

    if (result.ok) {
      const href = `/bookings/${result.bookingId}/confirmation`;
      setConfirmationHref(href);
      router.push(href);
      return;
    }

    const retrySafe = "retrySafe" in result && result.retrySafe === true;
    if (!retrySafe) submission.current = null;
    setUncertain(retrySafe);
    setError({ message: result.error });
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isReview) {
      void sendRequest();
      return;
    }

    const validationError = stepError();
    if (validationError) {
      setError({ message: validationError });
      return;
    }
    showStep(returnToReview ? steps.length - 1 : step + 1);
  }

  const address = [
    location.addressLine1,
    location.addressLine2,
    location.area,
    location.city,
  ]
    .map((part) => part.trim())
    .filter(Boolean)
    .join(", ");
  const cadenceOptions = Object.entries(commercialLaundryCadenceLabels);

  return (
    <div className={styles.flow}>
      <aside className={styles.summary} aria-label="Service summary">
        <p>{providerName}</p>
        <h2>{serviceName}</h2>
      </aside>

      {confirmationHref ? (
        <div className={styles.step}>
          <p role="status">Quote request sent.</p>
          <Link className={styles.link} href={confirmationHref}>
            View booking confirmation
          </Link>
        </div>
      ) : (
        <form className={styles.form} onSubmit={submit} noValidate>
          <div className={styles.progress}>
            <p>
              Step {step + 1} of {steps.length}
            </p>
            <ol aria-label="Request progress">
              {steps.map((item, index) => (
                <li
                  key={item.id}
                  aria-current={index === step ? "step" : undefined}
                  data-reached={index <= step}
                >
                  {item.label}
                </li>
              ))}
            </ol>
          </div>

          <section
            className={styles.step}
            aria-labelledby="commercial-step-heading"
          >
            <h2 id="commercial-step-heading" ref={heading} tabIndex={-1}>
              {current.heading}
            </h2>
            {error && (
              <p
                className={styles.error}
                ref={errorMessage}
                tabIndex={-1}
                role="alert"
              >
                {uncertain ? (
                  <>
                    We couldn’t confirm that your request was sent. Retry here
                    to check the same request. If you reload, check{" "}
                    <Link href="/dashboard/bookings">My bookings</Link> before
                    sending a new request.
                  </>
                ) : (
                  error.message
                )}
              </p>
            )}

            {current.id === "site" && (
              <p className={styles.hint}>Pickup and return use this address.</p>
            )}
            <div hidden={current.id !== "site"}>
              <LocationPicker
                savedLocations={savedLocations}
                value={location}
                onChange={(next) => {
                  setLocation(next);
                  setError(null);
                }}
              />
            </div>

            {current.id === "batch" && (
              <div className={styles.notes} onChange={() => setError(null)}>
                <div className={styles.dateFields}>
                  <label>
                    Estimated quantity
                    <input
                      type="number"
                      min={quantityUnit === "kg" ? "0.01" : "1"}
                      step={quantityUnit === "kg" ? "0.01" : "1"}
                      inputMode={quantityUnit === "kg" ? "decimal" : "numeric"}
                      value={quantity}
                      onChange={(event) => setQuantity(event.target.value)}
                      required
                    />
                  </label>
                  <div>
                    <label htmlFor="commercial-laundry-quantity-unit">
                      Quantity unit
                    </label>
                    <select
                      id="commercial-laundry-quantity-unit"
                      value={quantityUnit}
                      onChange={(event) =>
                        setQuantityUnit(
                          event.target.value === "pieces" ? "pieces" : "kg",
                        )
                      }
                    >
                      <option value="kg">Kilograms</option>
                      <option value="pieces">Pieces</option>
                    </select>
                  </div>
                </div>
                <div>
                  <label htmlFor="commercial-laundry-description">
                    Items and requirements
                  </label>
                  <textarea
                    id="commercial-laundry-description"
                    aria-describedby="commercial-laundry-description-help"
                    rows={4}
                    maxLength={500}
                    value={description}
                    onChange={(event) => setDescription(event.target.value)}
                    required
                  />
                  <p
                    id="commercial-laundry-description-help"
                    className={styles.hint}
                  >
                    List what you’re sending and any washing, pressing, or
                    sorting instructions.
                  </p>
                </div>
                <div>
                  <label htmlFor="commercial-laundry-cadence">
                    Preferred frequency
                  </label>
                  <select
                    id="commercial-laundry-cadence"
                    value={cadence}
                    onChange={(event) =>
                      setCadence(
                        event.target
                          .value as CommercialLaundryRequestInput["cadence"],
                      )
                    }
                  >
                    {cadenceOptions.map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            {current.id === "schedule" && (
              <div
                className={styles.laundryFields}
                onChange={() => setError(null)}
              >
                <p className={styles.hint}>
                  Use East Africa Time. The provider reviews these preferred
                  times before sending a quote.
                  {noticeHours > 0 &&
                    ` Choose a pickup at least ${noticeHours} ${noticeHours === 1 ? "hour" : "hours"} ahead.`}
                </p>
                <LaundryWindowFields
                  name="Pickup"
                  value={pickup}
                  minDate={dateToday}
                  onChange={setPickup}
                />
                <LaundryWindowFields
                  name="Return"
                  value={dropoff}
                  minDate={pickup.date || dateToday}
                  onChange={setDropoff}
                />
              </div>
            )}

            {isReview && windows && (
              <>
                <dl className={styles.review}>
                  <div>
                    <div>
                      <dt>Business address</dt>
                      <dd>{address}</dd>
                      {location.accessNotes.trim() && (
                        <dd className={styles.hint}>
                          {location.accessNotes.trim()}
                        </dd>
                      )}
                    </div>
                    <button
                      type="button"
                      aria-label="Edit business address"
                      disabled={pending || uncertain}
                      onClick={() => showStep(0, true)}
                    >
                      Edit
                    </button>
                  </div>
                  <div>
                    <div>
                      <dt>First batch</dt>
                      <dd>{description.trim()}</dd>
                      <dd className={styles.hint}>
                        Estimated {quantityFormat.format(estimatedQuantity)}{" "}
                        {quantityUnit} ·{" "}
                        {commercialLaundryCadenceLabels[cadence]}
                      </dd>
                    </div>
                    <button
                      type="button"
                      aria-label="Edit batch"
                      disabled={pending || uncertain}
                      onClick={() => showStep(1, true)}
                    >
                      Edit
                    </button>
                  </div>
                  <div>
                    <div>
                      <dt>Preferred pickup and return</dt>
                      <dd>
                        Pickup{" "}
                        {formatWeeklyLaundryWindow(
                          windows.pickupStart,
                          windows.pickupEnd,
                        )}
                      </dd>
                      <dd>
                        Return{" "}
                        {formatWeeklyLaundryWindow(
                          windows.returnStart,
                          windows.returnEnd,
                        )}
                      </dd>
                    </div>
                    <button
                      type="button"
                      aria-label="Edit schedule"
                      disabled={pending || uncertain}
                      onClick={() => showStep(2, true)}
                    >
                      Edit
                    </button>
                  </div>
                </dl>
                <p className={styles.hint}>
                  You’re requesting a quote for your first batch. You’ll review
                  the price and schedule before approving the booking.
                </p>
              </>
            )}
          </section>

          <div className={styles.actions} aria-busy={pending}>
            {step > 0 && (
              <button
                type="button"
                className={styles.back}
                disabled={pending || uncertain}
                onClick={() =>
                  showStep(returnToReview ? steps.length - 1 : step - 1)
                }
              >
                <ArrowLeft size={17} aria-hidden="true" /> Back
              </button>
            )}
            <button type="submit" className={styles.primary} disabled={pending}>
              {pending ? (
                <>
                  <Loader2
                    size={17}
                    className={styles.spinner}
                    aria-hidden="true"
                  />{" "}
                  Sending…
                </>
              ) : isReview ? (
                uncertain ? (
                  "Check the same request"
                ) : (
                  "Request a quote"
                )
              ) : (
                <>
                  {returnToReview ? "Back to review" : "Continue"}
                  <ArrowRight size={17} aria-hidden="true" />
                </>
              )}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
