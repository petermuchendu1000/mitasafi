"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowRight, Check, Home, Search } from "lucide-react";
import { SaveSearchButton } from "@/components/browse/SaveSearchButton";
import { findPlace, places } from "@/lib/site/places";
import type { ListingIntent } from "@/lib/listings/intent";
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
import { HomeJourneyLeadForm } from "./HomeJourneyLeadForm";

const stepTitles = [
  "Rent or buy",
  "Property type",
  "Location",
  "Budget",
  "Bedrooms",
  "Timeline",
  "Review",
] as const;

const timelineLabels: Record<(typeof HOME_JOURNEY_TIMELINES)[number], string> = {
  asap: "As soon as possible",
  "1-3-months": "In 1–3 months",
  "3-6-months": "In 3–6 months",
  exploring: "I’m still exploring",
};

const money = new Intl.NumberFormat("en-KE", {
  style: "currency",
  currency: "KES",
  maximumFractionDigits: 0,
});

const inputClass =
  "min-h-12 w-full rounded-lg border border-gray-300 bg-white px-3 text-base text-gray-950 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700";
const choiceClass =
  "flex min-h-12 cursor-pointer items-start gap-3 rounded-lg border border-gray-300 bg-white p-3 text-left transition-colors hover:border-brand-600 has-[:checked]:border-brand-700 has-[:checked]:bg-brand-50";

interface FindMyHomeJourneyProps {
  isAuthenticated?: boolean;
  userId?: string;
  userEmail?: string;
  userPhone?: string;
  userName?: string;
  initialCriteria?: HomeJourneyCriteria;
}

export function FindMyHomeJourney({
  isAuthenticated = false,
  userId,
  userEmail,
  userPhone,
  userName,
  initialCriteria,
}: FindMyHomeJourneyProps) {
  const [criteria, setCriteria] = useState<HomeJourneyCriteria>({
    ...(initialCriteria ?? DEFAULT_HOME_JOURNEY_CRITERIA),
  });
  const [step, setStep] = useState(initialCriteria ? 7 : 1);
  const [error, setError] = useState<string | null>(null);
  const place = findPlace(criteria.location);
  const propertyTypes = HOME_JOURNEY_PROPERTY_TYPES.filter((type) =>
    (type.intents as readonly string[]).includes(criteria.intent),
  );
  const locations = useMemo(
    () =>
      places
        .map(({ name, slug }) => ({ name, slug }))
        .sort((a, b) => a.name.localeCompare(b.name, "en-KE")),
    [],
  );
  const valid = homeJourneyCriteriaSchema.safeParse(criteria).success;
  const resultsHref = valid
    ? `/properties?${homeJourneySearchParams(criteria).toString()}`
    : "/find-my-home";

  function update(patch: Partial<HomeJourneyCriteria>) {
    setCriteria((current) => ({ ...current, ...patch }));
    setError(null);
  }

  function chooseIntent(intent: ListingIntent) {
    setCriteria((current) => {
      const typeAllowed = HOME_JOURNEY_PROPERTY_TYPES.some(
        (type) =>
          type.value === current.propertyType &&
          (type.intents as readonly string[]).includes(intent),
      );
      return {
        ...current,
        intent,
        propertyType: typeAllowed ? current.propertyType : "",
        bedroomsMin: null,
        bedroomsMax: null,
      };
    });
    setError(null);
  }

  function choosePropertyType(propertyType: string) {
    update({
      propertyType,
      ...(propertyType === "land"
        ? { bedroomsMin: null, bedroomsMax: null }
        : {}),
    });
  }

  function next() {
    const issue = homeJourneyStepError(step, criteria);
    if (issue) {
      setError(issue);
      return;
    }
    setError(null);
    setStep((current) => Math.min(7, current + 1));
  }

  function back() {
    setError(null);
    setStep((current) => Math.max(1, current - 1));
  }

  return (
    <div className="mx-auto w-full max-w-3xl">
      <div className="mb-6">
        <div className="mb-2 flex items-center justify-between gap-4 text-sm font-semibold text-gray-700">
          <span>Step {step} of 7</span>
          <span>{stepTitles[step - 1]}</span>
        </div>
        <div
          className="h-2 overflow-hidden rounded-full bg-gray-200"
          role="progressbar"
          aria-label="Find My Home progress"
          aria-valuemin={1}
          aria-valuemax={7}
          aria-valuenow={step}
        >
          <div
            className="h-full rounded-full bg-brand-700 transition-[width]"
            style={{ width: `${(step / 7) * 100}%` }}
          />
        </div>
      </div>

      <section className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm sm:p-7" aria-labelledby="journey-step-title">
        <h2 id="journey-step-title" className="text-xl font-bold text-gray-950 sm:text-2xl">
          {step === 1 && "What are you looking to do?"}
          {step === 2 && "What type of property?"}
          {step === 3 && "Where would you like to live?"}
          {step === 4 && "What is your budget?"}
          {step === 5 && (criteria.propertyType === "land" ? "Tell us about the plot" : "How many bedrooms?")}
          {step === 6 && "When are you planning to move?"}
          {step === 7 && "Review your home search"}
        </h2>

        <div className="mt-6">
          {step === 1 && (
            <fieldset>
              <legend className="sr-only">Choose rent or buy</legend>
              <div className="grid gap-3 sm:grid-cols-2">
                {(["rent", "sale"] as const).map((intent) => (
                  <label key={intent} className={choiceClass}>
                    <input
                      type="radio"
                      name="intent"
                      value={intent}
                      checked={criteria.intent === intent}
                      onChange={() => chooseIntent(intent)}
                      className="mt-1 size-4 accent-brand-700"
                    />
                    <span>
                      <strong className="block text-gray-950">{intent === "rent" ? "Rent a home" : "Buy a home or land"}</strong>
                      <span className="mt-1 block text-sm text-gray-600">
                        {intent === "rent"
                          ? "Monthly rent, deposits and rental applications."
                          : "Purchase prices, residential plots and team-assisted enquiries."}
                      </span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
          )}

          {step === 2 && (
            <fieldset>
              <legend className="sr-only">Choose a property type</legend>
              <div className="grid gap-3 sm:grid-cols-2">
                {propertyTypes.map((type) => (
                  <label key={type.value} className={choiceClass}>
                    <input
                      type="radio"
                      name="propertyType"
                      value={type.value}
                      checked={criteria.propertyType === type.value}
                      onChange={() => choosePropertyType(type.value)}
                      className="mt-1 size-4 accent-brand-700"
                    />
                    <span className="font-semibold text-gray-900">{type.label}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          )}

          {step === 3 && (
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="journey-location" className="mb-1.5 block text-sm font-semibold text-gray-900">Town</label>
                <select
                  id="journey-location"
                  className={inputClass}
                  value={criteria.location}
                  onChange={(event) => update({ location: event.target.value, area: "" })}
                >
                  <option value="">Choose a town</option>
                  {locations.map((location) => <option key={location.slug} value={location.slug}>{location.name}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor="journey-area" className="mb-1.5 block text-sm font-semibold text-gray-900">Neighbourhood <span className="font-normal text-gray-500">(optional)</span></label>
                <select
                  id="journey-area"
                  className={inputClass}
                  value={criteria.area}
                  disabled={!place}
                  onChange={(event) => update({ area: event.target.value })}
                >
                  <option value="">Any neighbourhood</option>
                  {place?.areas.map((area) => <option key={area} value={area}>{area}</option>)}
                </select>
              </div>
            </div>
          )}

          {step === 4 && (
            <fieldset>
              <legend className="mb-3 text-sm text-gray-600">
                {criteria.intent === "sale" ? "Enter a purchase budget in Kenyan shillings." : "Enter a monthly rent range in Kenyan shillings."}
              </legend>
              <div className="grid gap-4 sm:grid-cols-2">
                <PriceInput id="journey-min-price" label="Minimum (optional)" value={criteria.priceMin} onChange={(priceMin) => update({ priceMin })} />
                <PriceInput id="journey-max-price" label="Maximum (optional)" value={criteria.priceMax} onChange={(priceMax) => update({ priceMax })} />
              </div>
            </fieldset>
          )}

          {step === 5 && (
            <div className="space-y-5">
              {criteria.propertyType === "land" ? (
                <div className="rounded-lg bg-brand-50 p-4 text-sm leading-relaxed text-brand-950">
                  <Home className="mb-2 size-6 text-brand-700" aria-hidden="true" />
                  Bedroom and bathroom filters do not apply to residential land.
                  We’ll use your location, budget and timeline instead. Plot size
                  can be compared on each listing.
                </div>
              ) : (
                <div className="grid gap-4 sm:grid-cols-2">
                  <BedroomInput id="journey-min-beds" label="Minimum (optional)" value={criteria.bedroomsMin} onChange={(bedroomsMin) => update({ bedroomsMin })} />
                  <BedroomInput id="journey-max-beds" label="Maximum (optional)" value={criteria.bedroomsMax} onChange={(bedroomsMax) => update({ bedroomsMax })} />
                </div>
              )}
              <fieldset>
                <legend className="mb-2 text-sm font-semibold text-gray-900">Optional preferences</legend>
                <div className="grid gap-2">
                  {([
                    ["verifiedOnly", "Verified listings only"],
                    ["availableNow", "Available now"],
                    ["hasTour", "Has a video tour"],
                  ] as const).map(([key, label]) => (
                    <label key={key} className="flex min-h-11 items-center gap-2.5 text-sm text-gray-800">
                      <input
                        type="checkbox"
                        checked={criteria[key]}
                        onChange={(event) =>
                          key === "verifiedOnly"
                            ? update({ verifiedOnly: event.target.checked })
                            : key === "availableNow"
                              ? update({ availableNow: event.target.checked })
                              : update({ hasTour: event.target.checked })
                        }
                        className="size-4 accent-brand-700"
                      />
                      {label}
                    </label>
                  ))}
                </div>
              </fieldset>
            </div>
          )}

          {step === 6 && (
            <fieldset>
              <legend className="sr-only">Choose your timeline</legend>
              <div className="grid gap-3">
                {HOME_JOURNEY_TIMELINES.map((timeline) => (
                  <label key={timeline} className={choiceClass}>
                    <input
                      type="radio"
                      name="timeline"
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

          {step === 7 && !valid && (
            <p role="alert" className="rounded-lg bg-red-50 p-4 text-sm text-red-700">
              Some choices need attention. Use Back to review your property,
              location, budget and bedroom filters before searching.
            </p>
          )}

          {step === 7 && valid && (
            <div className="space-y-6">
              <dl className="grid gap-x-5 gap-y-3 rounded-xl bg-gray-50 p-4 text-sm sm:grid-cols-2">
                <ReviewItem label="Intent" value={criteria.intent === "sale" ? "Buy" : "Rent"} />
                <ReviewItem label="Property" value={HOME_JOURNEY_PROPERTY_TYPES.find((type) => type.value === criteria.propertyType)?.label ?? criteria.propertyType} />
                <ReviewItem label="Location" value={[place?.name, criteria.area].filter(Boolean).join(" · ")} />
                <ReviewItem label="Timeline" value={timelineLabels[criteria.timeline]} />
                <ReviewItem label="Budget" value={`${criteria.priceMin !== null ? money.format(criteria.priceMin) : "Any minimum"} – ${criteria.priceMax !== null ? money.format(criteria.priceMax) : "Any maximum"}`} />
                <ReviewItem label="Bedrooms" value={criteria.propertyType === "land" ? "Not applicable" : `${criteria.bedroomsMin ?? "Any"} – ${criteria.bedroomsMax ?? "Any"}`} />
                <ReviewItem
                  label="Preferences"
                  value={[
                    criteria.verifiedOnly ? "Verified" : "",
                    criteria.availableNow ? "Available now" : "",
                    criteria.hasTour ? "Video tour" : "",
                  ].filter(Boolean).join(", ") || "None"}
                />
              </dl>
              <div className="flex flex-col gap-3 sm:flex-row">
                <Link href={resultsHref} className="action-primary inline-flex min-h-12 flex-1 items-center justify-center gap-2 rounded-lg px-4 py-3 text-sm font-semibold">
                  <Search className="size-4" aria-hidden="true" /> See matching {criteria.intent === "sale" ? "properties" : "rentals"}
                </Link>
                <button type="button" onClick={() => { setCriteria({ ...DEFAULT_HOME_JOURNEY_CRITERIA }); setStep(1); }} className="inline-flex min-h-12 items-center justify-center rounded-lg border border-gray-300 px-4 py-3 text-sm font-semibold text-gray-700 hover:bg-gray-50">
                  Start over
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
                buttonText="Get alerts for this search"
                className="w-full"
              />
              <HomeJourneyLeadForm
                leadType="search"
                intent={criteria.intent}
                criteria={{ ...criteria }}
                userName={userName}
                userEmail={userEmail}
                userPhone={userPhone}
              />
            </div>
          )}
        </div>

        {error && <p role="alert" className="mt-5 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}

        {step < 7 && (
          <div className="mt-7 flex items-center justify-between gap-3 border-t border-gray-100 pt-5">
            <button type="button" onClick={back} disabled={step === 1} className="inline-flex min-h-11 items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-50 disabled:invisible">
              <ArrowLeft className="size-4" aria-hidden="true" /> Back
            </button>
            <button type="button" onClick={next} className="action-primary inline-flex min-h-11 items-center gap-2 rounded-lg px-5 py-2.5 text-sm font-semibold">
              Continue <ArrowRight className="size-4" aria-hidden="true" />
            </button>
          </div>
        )}
        {step === 7 && (
          <button type="button" onClick={back} className="mt-5 inline-flex min-h-11 items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-50">
            <ArrowLeft className="size-4" aria-hidden="true" /> Back to previous step
          </button>
        )}
      </section>
      <p className="mt-4 flex items-start gap-2 text-xs leading-relaxed text-gray-500">
        <Check className="mt-0.5 size-4 shrink-0 text-brand-700" aria-hidden="true" />
        Your criteria are used only to find matching listings, deliver the alert
        you request, or route your optional enquiry to the MitaSafi team.
      </p>
    </div>
  );
}

function PriceInput({ id, label, value, onChange }: { id: string; label: string; value: number | null; onChange: (value: number | null) => void }) {
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-semibold text-gray-900">{label}</label>
      <input
        id={id}
        type="number"
        inputMode="numeric"
        min={0}
        max={MAX_HOME_JOURNEY_PRICE}
        step={1000}
        value={value ?? ""}
        onChange={(event) => onChange(event.target.value === "" ? null : Number(event.target.value))}
        className={inputClass}
        placeholder="e.g. 5000000"
      />
    </div>
  );
}

function BedroomInput({ id, label, value, onChange }: { id: string; label: string; value: number | null; onChange: (value: number | null) => void }) {
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-semibold text-gray-900">{label}</label>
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

export default FindMyHomeJourney;
