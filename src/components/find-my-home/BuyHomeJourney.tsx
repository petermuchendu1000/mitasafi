"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowRight, Check, Home, Search } from "lucide-react";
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
import { BuySearchLeadForm } from "./BuySearchLeadForm";

const stepTitles = [
  "Purchase property",
  "Purchase location",
  "Purchase budget",
  "Purchase details",
  "Buying timeline",
  "Review",
] as const;

const timelineLabels: Record<(typeof HOME_JOURNEY_TIMELINES)[number], string> = {
  asap: "I’m ready to buy now",
  "1-3-months": "I hope to buy in 1 to 3 months",
  "3-6-months": "I hope to buy in 3 to 6 months",
  exploring: "I’m researching the property market",
};

const purchasePropertyTypes = HOME_JOURNEY_PROPERTY_TYPES.filter((type) =>
  (type.intents as readonly string[]).includes("sale"),
);
const defaultBuyCriteria: HomeJourneyCriteria = {
  ...DEFAULT_HOME_JOURNEY_CRITERIA,
  intent: "sale",
  availableNow: false,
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

interface BuyHomeJourneyProps {
  isAuthenticated?: boolean;
  userId?: string;
  userEmail?: string;
  userPhone?: string;
  userName?: string;
  initialCriteria?: HomeJourneyCriteria;
}

export function BuyHomeJourney({
  isAuthenticated = false,
  userId,
  userEmail,
  userPhone,
  userName,
  initialCriteria,
}: BuyHomeJourneyProps) {
  const [criteria, setCriteria] = useState<HomeJourneyCriteria>({
    ...defaultBuyCriteria,
    ...initialCriteria,
    intent: "sale",
    availableNow: false,
  });
  const [step, setStep] = useState(initialCriteria ? 6 : 1);
  const [error, setError] = useState<string | null>(null);
  const place = findPlace(criteria.location);
  const isLand = criteria.propertyType === "land";
  const locations = useMemo(
    () => places.map(({ name, slug }) => ({ name, slug })).sort((a, b) => a.name.localeCompare(b.name, "en-KE")),
    [],
  );
  const valid = criteria.intent === "sale" && homeJourneyCriteriaSchema.safeParse(criteria).success;
  const resultsHref = valid
    ? `/properties?${homeJourneySearchParams(criteria).toString()}`
    : "/find-my-home/buy";
  const heading = step === 1
    ? "What do you want to buy?"
    : step === 2
      ? "Where do you want to buy?"
      : step === 3
        ? "What is your purchase budget?"
        : step === 4
          ? isLand
            ? "Tell us about your plot preferences"
            : "How many bedrooms do you need?"
          : step === 5
            ? "When are you hoping to buy?"
            : "Review your purchase search";

  function update(patch: Partial<HomeJourneyCriteria>) {
    setCriteria((current) => ({ ...current, ...patch, intent: "sale", availableNow: false }));
    setError(null);
  }

  function choosePropertyType(propertyType: string) {
    update({
      propertyType,
      ...(propertyType === "land" ? { bedroomsMin: null, bedroomsMax: null } : {}),
    });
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
    setCriteria({ ...defaultBuyCriteria });
    setStep(1);
    setError(null);
  }

  return (
    <div className="mx-auto w-full max-w-3xl">
      <div className="mb-6">
        <div className="mb-2 flex items-center justify-between gap-4 text-sm font-semibold text-gray-700">
          <span>Buying step {step} of 6</span>
          <span>{stepTitles[step - 1]}</span>
        </div>
        <div
          className="h-2 overflow-hidden rounded-full bg-gray-200"
          role="progressbar"
          aria-label="Buying journey progress"
          aria-valuemin={1}
          aria-valuemax={6}
          aria-valuenow={step}
        >
          <div className="h-full rounded-full bg-brand-700 transition-[width]" style={{ width: `${(step / 6) * 100}%` }} />
        </div>
      </div>

      <section className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm sm:p-7" aria-labelledby="buying-step-title">
        <h2 id="buying-step-title" className="text-xl font-bold text-gray-950 sm:text-2xl">{heading}</h2>

        <div className="mt-6">
          {step === 1 && (
            <fieldset>
              <legend className="sr-only">Choose a property type to buy</legend>
              <div className="grid gap-3 sm:grid-cols-2">
                {purchasePropertyTypes.map((type) => (
                  <label key={type.value} className={choiceClass}>
                    <input
                      type="radio"
                      name="buy-property-type"
                      value={type.value}
                      checked={criteria.propertyType === type.value}
                      onChange={() => choosePropertyType(type.value)}
                      className="mt-1 size-4 accent-brand-700"
                    />
                    <span>
                      <strong className="block text-gray-950">{type.label} to buy</strong>
                      <span className="mt-1 block text-sm text-gray-600">
                        {type.value === "land" ? "Residential plot with a purchase price" : "Home with a one-off purchase price"}
                      </span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
          )}

          {step === 2 && (
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="buy-location" className={labelClass}>Purchase town</label>
                <select
                  id="buy-location"
                  className={inputClass}
                  value={criteria.location}
                  onChange={(event) => update({ location: event.target.value, area: "" })}
                >
                  <option value="">Choose a purchase location</option>
                  {locations.map((location) => <option key={location.slug} value={location.slug}>{location.name}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor="buy-area" className={labelClass}>Purchase neighbourhood <span className="font-normal text-gray-500">(optional)</span></label>
                <select
                  id="buy-area"
                  className={inputClass}
                  value={criteria.area}
                  disabled={!place}
                  onChange={(event) => update({ area: event.target.value })}
                >
                  <option value="">Any purchase neighbourhood</option>
                  {place?.areas.map((area) => <option key={area} value={area}>{area}</option>)}
                </select>
              </div>
            </div>
          )}

          {step === 3 && (
            <fieldset>
              <legend className="mb-3 text-sm text-gray-600">Enter a one-off purchase price in Kenyan shillings.</legend>
              <div className="grid gap-4 sm:grid-cols-2">
                <PriceInput id="buy-min-price" label="Minimum purchase price (optional)" value={criteria.priceMin} onChange={(priceMin) => update({ priceMin })} />
                <PriceInput id="buy-max-price" label="Maximum purchase price (optional)" value={criteria.priceMax} onChange={(priceMax) => update({ priceMax })} />
              </div>
              <p className="mt-3 text-sm text-gray-600">This is a purchase budget, not a monthly rental payment.</p>
            </fieldset>
          )}

          {step === 4 && (
            <div className="space-y-5">
              {isLand ? (
                <div className="rounded-lg bg-brand-50 p-4 text-sm leading-relaxed text-brand-950">
                  <Home className="mb-2 size-6 text-brand-700" aria-hidden="true" />
                  Plot size, title details and road access can be compared on each
                  listing. We’ll use your purchase location, budget and timeline here.
                </div>
              ) : (
                <div className="grid gap-4 sm:grid-cols-2">
                  <BedroomInput id="buy-min-beds" label="Minimum bedrooms (optional)" value={criteria.bedroomsMin} onChange={(bedroomsMin) => update({ bedroomsMin })} />
                  <BedroomInput id="buy-max-beds" label="Maximum bedrooms (optional)" value={criteria.bedroomsMax} onChange={(bedroomsMax) => update({ bedroomsMax })} />
                </div>
              )}
              <fieldset>
                <legend className="mb-2 text-sm font-semibold text-gray-900">Purchase preferences</legend>
                <div className="grid gap-2">
                  <label className="flex min-h-11 items-center gap-2.5 text-sm text-gray-800">
                    <input type="checkbox" checked={criteria.verifiedOnly} onChange={(event) => update({ verifiedOnly: event.target.checked })} className="size-4 accent-brand-700" />
                    Verified sale listings only
                  </label>
                  <label className="flex min-h-11 items-center gap-2.5 text-sm text-gray-800">
                    <input type="checkbox" checked={criteria.hasTour} onChange={(event) => update({ hasTour: event.target.checked })} className="size-4 accent-brand-700" />
                    Property has a video tour
                  </label>
                </div>
              </fieldset>
            </div>
          )}

          {step === 5 && (
            <fieldset>
              <legend className="sr-only">Choose your buying timeline</legend>
              <div className="grid gap-3">
                {HOME_JOURNEY_TIMELINES.map((timeline) => (
                  <label key={timeline} className={choiceClass}>
                    <input
                      type="radio"
                      name="buy-timeline"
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
              Some purchase choices need attention. Use Back to review the property, location, purchase budget and buying details.
            </p>
          )}

          {step === 6 && valid && (
            <div className="space-y-6">
              <dl className="grid gap-x-5 gap-y-3 rounded-xl bg-gray-50 p-4 text-sm sm:grid-cols-2">
                <ReviewItem label="Purchase property" value={purchasePropertyTypes.find((type) => type.value === criteria.propertyType)?.label ?? criteria.propertyType} />
                <ReviewItem label="Purchase location" value={[place?.name, criteria.area].filter(Boolean).join(", ")} />
                <ReviewItem label="Purchase budget" value={`${criteria.priceMin !== null ? money.format(criteria.priceMin) : "Any minimum"} to ${criteria.priceMax !== null ? money.format(criteria.priceMax) : "Any maximum"}`} />
                {isLand ? (
                  <ReviewItem label="Plot details" value="Compare size and title details on each listing" />
                ) : (
                  <ReviewItem label="Bedrooms" value={`${criteria.bedroomsMin ?? "Any"} to ${criteria.bedroomsMax ?? "Any"}`} />
                )}
                <ReviewItem label="Buying timeline" value={timelineLabels[criteria.timeline]} />
                <ReviewItem label="Purchase preferences" value={[criteria.verifiedOnly ? "Verified sale listing" : "", criteria.hasTour ? "Video tour" : ""].filter(Boolean).join(", ") || "None"} />
              </dl>
              <div className="flex flex-col gap-3 sm:flex-row">
                <Link href={resultsHref} className="action-primary inline-flex min-h-12 flex-1 items-center justify-center gap-2 rounded-lg px-4 py-3 text-sm font-semibold">
                  <Search className="size-4" aria-hidden="true" /> See homes and land for sale
                </Link>
                <button type="button" onClick={startOver} className="inline-flex min-h-12 items-center justify-center rounded-lg border border-gray-300 px-4 py-3 text-sm font-semibold text-gray-700 hover:bg-gray-50">
                  Start the buying search over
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
                buttonText="Get property sale alerts"
                className="w-full"
              />
              <BuySearchLeadForm criteria={criteria} userName={userName} userEmail={userEmail} userPhone={userPhone} />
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
              {step === 5 ? "Review purchase search" : "Continue"} <ArrowRight className="size-4" aria-hidden="true" />
            </button>
          </div>
        ) : (
          <button type="button" onClick={back} className="mt-5 inline-flex min-h-11 items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-50">
            <ArrowLeft className="size-4" aria-hidden="true" /> Back to buying timeline
          </button>
        )}
      </section>
      <p className="mt-4 flex items-start gap-2 text-xs leading-relaxed text-gray-500">
        <Check className="mt-0.5 size-4 shrink-0 text-brand-700" aria-hidden="true" />
        Your purchase criteria are used only to find sale listings, deliver requested sale alerts, or route your optional request to the buying team.
      </p>
    </div>
  );
}

function PriceInput({ id, label, value, onChange }: { id: string; label: string; value: number | null; onChange: (value: number | null) => void }) {
  return (
    <div>
      <label htmlFor={id} className={labelClass}>{label}</label>
      <input
        id={id}
        type="number"
        inputMode="numeric"
        min={0}
        max={MAX_HOME_JOURNEY_PRICE}
        step={100000}
        value={value ?? ""}
        onChange={(event) => onChange(event.target.value === "" ? null : Number(event.target.value))}
        className={inputClass}
        placeholder="e.g. 8500000"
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

export default BuyHomeJourney;
