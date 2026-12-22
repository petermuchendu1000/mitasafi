"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowRight, Check, Search } from "lucide-react";
import { SaveSearchButton } from "@/components/browse/SaveSearchButton";
import {
  DEFAULT_HOME_JOURNEY_CRITERIA,
  HOME_JOURNEY_PROPERTY_TYPES,
  HOME_JOURNEY_TIMELINES,
  MAX_HOME_JOURNEY_PRICE,
  homeJourneyAlertCriteria,
  homeJourneyCriteriaSchema,
  homeJourneySearchParams,
  homeJourneyStepError,
  type HomeJourneyCriteria,
} from "@/lib/find-my-home/criteria";
import { findPlace, places } from "@/lib/site/places";
import { RentSearchLeadForm } from "./RentSearchLeadForm";

const stepTitles = [
  "Rental property",
  "Rental location",
  "Monthly budget",
  "Bedrooms",
  "Move-in timeline",
  "Review",
] as const;

const headings = [
  "What type of rental are you looking for?",
  "Where do you want to rent?",
  "What monthly rent can you afford?",
  "How many bedrooms do you need?",
  "When do you need to move?",
  "Review your rental search",
] as const;

const timelineLabels: Record<(typeof HOME_JOURNEY_TIMELINES)[number], string> = {
  asap: "I need to move as soon as possible",
  "1-3-months": "I’m moving in 1 to 3 months",
  "3-6-months": "I’m moving in 3 to 6 months",
  exploring: "I’m exploring rental options",
};

const rentalPropertyTypes = HOME_JOURNEY_PROPERTY_TYPES.filter((type) =>
  (type.intents as readonly string[]).includes("rent"),
);
const defaultRentCriteria: HomeJourneyCriteria = {
  ...DEFAULT_HOME_JOURNEY_CRITERIA,
  intent: "rent",
};
const money = new Intl.NumberFormat("en-KE", {
  style: "currency",
  currency: "KES",
  maximumFractionDigits: 0,
});
const inputClass =
  "min-h-12 w-full rounded-lg border border-gray-300 bg-white px-3 text-base text-gray-950 placeholder:text-gray-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700";
const choiceClass =
  "flex min-h-12 cursor-pointer items-start gap-3 rounded-lg border border-gray-300 bg-white p-3 text-left transition-colors hover:border-brand-600 has-[:checked]:border-brand-700 has-[:checked]:bg-brand-50";
const labelClass = "mb-1.5 block text-sm font-semibold text-gray-900";

interface RentHomeJourneyProps {
  isAuthenticated?: boolean;
  userId?: string;
  userEmail?: string;
  userPhone?: string;
  userName?: string;
  initialCriteria?: HomeJourneyCriteria;
}

export function RentHomeJourney({
  isAuthenticated = false,
  userId,
  userEmail,
  userPhone,
  userName,
  initialCriteria,
}: RentHomeJourneyProps) {
  const [criteria, setCriteria] = useState<HomeJourneyCriteria>({
    ...defaultRentCriteria,
    ...initialCriteria,
    intent: "rent",
  });
  const [step, setStep] = useState(initialCriteria ? 6 : 1);
  const [error, setError] = useState<string | null>(null);
  const place = findPlace(criteria.location);
  const locations = useMemo(
    () => places.map(({ name, slug }) => ({ name, slug })).sort((a, b) => a.name.localeCompare(b.name, "en-KE")),
    [],
  );
  const valid = criteria.intent === "rent" && homeJourneyCriteriaSchema.safeParse(criteria).success;
  const resultsHref = valid
    ? `/properties?${homeJourneySearchParams(criteria).toString()}`
    : "/find-my-home/rent";

  function update(patch: Partial<HomeJourneyCriteria>) {
    setCriteria((current) => ({ ...current, ...patch, intent: "rent" }));
    setError(null);
  }

  function next() {
    const issue = homeJourneyStepError(step + 1, criteria);
    if (issue) {
      setError(issue);
      return;
    }
    setError(null);
    setStep((current) => Math.min(6, current + 1));
  }

  function back() {
    setError(null);
    setStep((current) => Math.max(1, current - 1));
  }

  function startOver() {
    setCriteria({ ...defaultRentCriteria });
    setStep(1);
    setError(null);
  }

  return (
    <div className="mx-auto w-full max-w-3xl">
      <div className="mb-6">
        <div className="mb-2 flex items-center justify-between gap-4 text-sm font-semibold text-gray-700">
          <span>Rental step {step} of 6</span>
          <span>{stepTitles[step - 1]}</span>
        </div>
        <div
          className="h-2 overflow-hidden rounded-full bg-gray-200"
          role="progressbar"
          aria-label="Rental journey progress"
          aria-valuemin={1}
          aria-valuemax={6}
          aria-valuenow={step}
        >
          <div className="h-full rounded-full bg-brand-700 transition-[width]" style={{ width: `${(step / 6) * 100}%` }} />
        </div>
      </div>

      <section className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm sm:p-7" aria-labelledby="rental-step-title">
        <h2 id="rental-step-title" className="text-xl font-bold text-gray-950 sm:text-2xl">{headings[step - 1]}</h2>

        <div className="mt-6">
          {step === 1 && (
            <fieldset>
              <legend className="sr-only">Choose a rental property type</legend>
              <div className="grid gap-3 sm:grid-cols-2">
                {rentalPropertyTypes.map((type) => (
                  <label key={type.value} className={choiceClass}>
                    <input
                      type="radio"
                      name="rent-property-type"
                      value={type.value}
                      checked={criteria.propertyType === type.value}
                      onChange={() => update({ propertyType: type.value })}
                      className="mt-1 size-4 accent-brand-700"
                    />
                    <span>
                      <strong className="block text-gray-950">{type.label} to rent</strong>
                      <span className="mt-1 block text-sm text-gray-600">Monthly rental listing</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
          )}

          {step === 2 && (
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="rent-location" className={labelClass}>Rental town</label>
                <select
                  id="rent-location"
                  className={inputClass}
                  value={criteria.location}
                  onChange={(event) => update({ location: event.target.value, area: "" })}
                >
                  <option value="">Choose a rental town</option>
                  {locations.map((location) => <option key={location.slug} value={location.slug}>{location.name}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor="rent-area" className={labelClass}>Rental neighbourhood <span className="font-normal text-gray-500">(optional)</span></label>
                <select
                  id="rent-area"
                  className={inputClass}
                  value={criteria.area}
                  disabled={!place}
                  onChange={(event) => update({ area: event.target.value })}
                >
                  <option value="">Any rental neighbourhood</option>
                  {place?.areas.map((area) => <option key={area} value={area}>{area}</option>)}
                </select>
              </div>
            </div>
          )}

          {step === 3 && (
            <fieldset>
              <legend className="mb-3 text-sm text-gray-600">Enter a monthly rent range in Kenyan shillings.</legend>
              <div className="grid gap-4 sm:grid-cols-2">
                <PriceInput id="rent-min-price" label="Minimum monthly rent (optional)" value={criteria.priceMin} onChange={(priceMin) => update({ priceMin })} placeholder="e.g. 25000" />
                <PriceInput id="rent-max-price" label="Maximum monthly rent (optional)" value={criteria.priceMax} onChange={(priceMax) => update({ priceMax })} placeholder="e.g. 60000" />
              </div>
              <p className="mt-3 text-sm text-gray-600">These amounts are per month, not a purchase price or deposit.</p>
            </fieldset>
          )}

          {step === 4 && (
            <div className="space-y-5">
              <div className="grid gap-4 sm:grid-cols-2">
                <BedroomInput id="rent-min-beds" label="Minimum bedrooms (optional)" value={criteria.bedroomsMin} onChange={(bedroomsMin) => update({ bedroomsMin })} />
                <BedroomInput id="rent-max-beds" label="Maximum bedrooms (optional)" value={criteria.bedroomsMax} onChange={(bedroomsMax) => update({ bedroomsMax })} />
              </div>
              <fieldset>
                <legend className="mb-2 text-sm font-semibold text-gray-900">Rental preferences</legend>
                <div className="grid gap-2">
                  <label className="flex min-h-11 items-center gap-2.5 text-sm text-gray-800">
                    <input type="checkbox" checked={criteria.verifiedOnly} onChange={(event) => update({ verifiedOnly: event.target.checked })} className="size-4 accent-brand-700" />
                    Verified rentals only
                  </label>
                  <label className="flex min-h-11 items-center gap-2.5 text-sm text-gray-800">
                    <input type="checkbox" checked={criteria.availableNow} onChange={(event) => update({ availableNow: event.target.checked })} className="size-4 accent-brand-700" />
                    Available for immediate move-in
                  </label>
                  <label className="flex min-h-11 items-center gap-2.5 text-sm text-gray-800">
                    <input type="checkbox" checked={criteria.hasTour} onChange={(event) => update({ hasTour: event.target.checked })} className="size-4 accent-brand-700" />
                    Rental has a video tour
                  </label>
                </div>
              </fieldset>
            </div>
          )}

          {step === 5 && (
            <fieldset>
              <legend className="sr-only">Choose your rental move-in timeline</legend>
              <div className="grid gap-3">
                {HOME_JOURNEY_TIMELINES.map((timeline) => (
                  <label key={timeline} className={choiceClass}>
                    <input
                      type="radio"
                      name="rent-timeline"
                      value={timeline}
                      checked={criteria.timeline === timeline}
                      onChange={() => update({ timeline })}
                      className="mt-1 size-4 accent-brand-700"
                    />
                    <span className="font-semibold text-gray-900">{timelineLabels[timeline]}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          )}

          {step === 6 && !valid && (
            <p role="alert" className="rounded-lg bg-red-50 p-4 text-sm text-red-700">
              Some rental choices need attention. Use Back to review the property, location, monthly rent and bedroom filters.
            </p>
          )}

          {step === 6 && valid && (
            <div className="space-y-6">
              <dl className="grid gap-x-5 gap-y-3 rounded-xl bg-gray-50 p-4 text-sm sm:grid-cols-2">
                <ReviewItem label="Rental property" value={rentalPropertyTypes.find((type) => type.value === criteria.propertyType)?.label ?? criteria.propertyType} />
                <ReviewItem label="Rental location" value={[place?.name, criteria.area].filter(Boolean).join(", ")} />
                <ReviewItem label="Monthly rent" value={`${criteria.priceMin !== null ? money.format(criteria.priceMin) : "Any minimum"} to ${criteria.priceMax !== null ? money.format(criteria.priceMax) : "Any maximum"} per month`} />
                <ReviewItem label="Bedrooms" value={`${criteria.bedroomsMin ?? "Any"} to ${criteria.bedroomsMax ?? "Any"}`} />
                <ReviewItem label="Move-in timeline" value={timelineLabels[criteria.timeline]} />
                <ReviewItem label="Rental preferences" value={[criteria.verifiedOnly ? "Verified" : "", criteria.availableNow ? "Immediate move-in" : "", criteria.hasTour ? "Video tour" : ""].filter(Boolean).join(", ") || "None"} />
              </dl>
              <div className="flex flex-col gap-3 sm:flex-row">
                <Link href={resultsHref} className="action-primary inline-flex min-h-12 flex-1 items-center justify-center gap-2 rounded-lg px-4 py-3 text-sm font-semibold">
                  <Search className="size-4" aria-hidden="true" /> See matching rentals
                </Link>
                <button type="button" onClick={startOver} className="inline-flex min-h-12 items-center justify-center rounded-lg border border-gray-300 px-4 py-3 text-sm font-semibold text-gray-700 hover:bg-gray-50">
                  Start the rental search over
                </button>
              </div>
              <SaveSearchButton
                searchCriteria={homeJourneyAlertCriteria(criteria)}
                source="find_my_home"
                isAuthenticated={isAuthenticated}
                userId={userId}
                userEmail={userEmail}
                userPhone={userPhone}
                variant="banner"
                buttonText="Get rental alerts"
                className="w-full"
              />
              <RentSearchLeadForm criteria={criteria} userName={userName} userEmail={userEmail} userPhone={userPhone} />
            </div>
          )}
        </div>

        {error && <p role="alert" className="mt-5 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}

        {step < 6 ? (
          <div className="mt-7 flex items-center justify-between gap-3 border-t border-gray-100 pt-5">
            <button type="button" onClick={back} disabled={step === 1} className="inline-flex min-h-11 items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-50 disabled:invisible">
              <ArrowLeft className="size-4" aria-hidden="true" /> Back
            </button>
            <button type="button" onClick={next} className="action-primary inline-flex min-h-11 items-center gap-2 rounded-lg px-5 py-2.5 text-sm font-semibold">
              {step === 5 ? "Review rental search" : "Continue"} <ArrowRight className="size-4" aria-hidden="true" />
            </button>
          </div>
        ) : (
          <button type="button" onClick={back} className="mt-5 inline-flex min-h-11 items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-50">
            <ArrowLeft className="size-4" aria-hidden="true" /> Back to move-in timeline
          </button>
        )}
      </section>
      <p className="mt-4 flex items-start gap-2 text-xs leading-relaxed text-gray-500">
        <Check className="mt-0.5 size-4 shrink-0 text-brand-700" aria-hidden="true" />
        Your rental criteria are used only to find rentals, deliver requested rental alerts, or route your optional request to the rental team.
      </p>
    </div>
  );
}

function PriceInput({ id, label, value, onChange, placeholder }: { id: string; label: string; value: number | null; onChange: (value: number | null) => void; placeholder: string }) {
  return (
    <div>
      <label htmlFor={id} className={labelClass}>{label}</label>
      <input
        id={id}
        type="number"
        inputMode="numeric"
        min={0}
        max={MAX_HOME_JOURNEY_PRICE}
        step={500}
        value={value ?? ""}
        onChange={(event) => onChange(event.target.value === "" ? null : Number(event.target.value))}
        className={inputClass}
        placeholder={placeholder}
      />
    </div>
  );
}

function BedroomInput({ id, label, value, onChange }: { id: string; label: string; value: number | null; onChange: (value: number | null) => void }) {
  return (
    <div>
      <label htmlFor={id} className={labelClass}>{label}</label>
      <input
        id={id}
        type="number"
        inputMode="numeric"
        min={0}
        max={20}
        step={1}
        value={value ?? ""}
        onChange={(event) => onChange(event.target.value === "" ? null : Number(event.target.value))}
        className={inputClass}
        placeholder="Any"
      />
    </div>
  );
}

function ReviewItem({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="font-semibold text-gray-500">{label}</dt>
      <dd className="mt-0.5 font-medium text-gray-950">{value}</dd>
    </div>
  );
}

export default RentHomeJourney;
