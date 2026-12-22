"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowRight, Search } from "lucide-react";
import { SaveSearchButton } from "@/components/browse/SaveSearchButton";
import {
  DEFAULT_HOME_JOURNEY_CRITERIA,
  HOME_JOURNEY_RENTAL_OPTIONS,
  HOME_JOURNEY_TIMELINES,
  MAX_HOME_JOURNEY_PRICE,
  findHomeJourneyRentalOption,
  homeJourneyAlertCriteria,
  homeJourneyCriteriaSchema,
  homeJourneySearchParams,
  homeJourneyStepError,
  type HomeJourneyCriteria,
} from "@/lib/find-my-home/criteria";
import { neighbourhoodSuggestions } from "@/lib/find-my-home/neighbourhoods";
import { findPlace, towns } from "@/lib/site/places";
import { BedroomInput, BudgetInput, journeyLabelClass } from "./JourneyInputs";
import { NeighbourhoodCombobox } from "./NeighbourhoodCombobox";
import { RentSearchLeadForm } from "./RentSearchLeadForm";
import { useStepHeading } from "./useStepHeading";

const stepTitles = ["Rental type", "Location", "Budget", "Bedrooms", "Timing", "Review"] as const;
const headings = [
  "What do you want to rent?",
  "Where do you want to rent?",
  "Monthly budget",
  "Bedrooms",
  "When do you need it?",
  "Review your search",
] as const;

const timelineLabels: Record<(typeof HOME_JOURNEY_TIMELINES)[number], string> = {
  asap: "As soon as possible",
  "1-3-months": "In 1 to 3 months",
  "3-6-months": "In 3 to 6 months",
  exploring: "I’m still exploring",
};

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

interface RentHomeJourneyProps {
  isAuthenticated?: boolean;
  userId?: string;
  userEmail?: string;
  userPhone?: string;
  userName?: string;
  initialCriteria?: HomeJourneyCriteria;
}

function withDerivedRentalOption(initialCriteria?: HomeJourneyCriteria): HomeJourneyCriteria {
  const criteria = {
    ...defaultRentCriteria,
    ...initialCriteria,
    intent: "rent" as const,
  };
  if (!criteria.rentalOption && criteria.propertyType) {
    const option = HOME_JOURNEY_RENTAL_OPTIONS.find(
      (item) => item.propertyType === criteria.propertyType,
    );
    if (option) criteria.rentalOption = option.value;
  }
  return criteria;
}

function bedroomRange(criteria: HomeJourneyCriteria) {
  if (criteria.bedroomsMin === null && criteria.bedroomsMax === null) return "Any";
  if (criteria.bedroomsMin === criteria.bedroomsMax) return String(criteria.bedroomsMin);
  return `${criteria.bedroomsMin ?? "Any"} to ${criteria.bedroomsMax ?? "Any"}`;
}

export function RentHomeJourney({
  isAuthenticated = false,
  userId,
  userEmail,
  userPhone,
  userName,
  initialCriteria,
}: RentHomeJourneyProps) {
  const [criteria, setCriteria] = useState<HomeJourneyCriteria>(() =>
    withDerivedRentalOption(initialCriteria),
  );
  const [step, setStep] = useState(initialCriteria ? 6 : 1);
  const [error, setError] = useState<string | null>(null);
  const { containerRef, headingRef } = useStepHeading(step);
  const place = findPlace(criteria.location);
  const selectedOption = findHomeJourneyRentalOption(criteria.rentalOption);
  const assisted = Boolean(selectedOption?.assisted);
  const locations = useMemo(
    () => towns.map(({ name, slug }) => ({ name, slug })).sort((a, b) => a.name.localeCompare(b.name, "en-KE")),
    [],
  );
  const neighbourhoods = useMemo(
    () => neighbourhoodSuggestions(criteria.location),
    [criteria.location],
  );
  const valid = criteria.intent === "rent" && homeJourneyCriteriaSchema.safeParse(criteria).success;
  const resultsHref = valid
    ? `/properties?${homeJourneySearchParams(criteria).toString()}`
    : "/find-my-home/rent";

  function update(patch: Partial<HomeJourneyCriteria>) {
    setCriteria((current) => ({ ...current, ...patch, intent: "rent" }));
    setError(null);
  }

  function chooseRentalOption(value: string) {
    const option = findHomeJourneyRentalOption(value);
    if (!option) return;
    update({
      rentalOption: option.value,
      propertyType: option.propertyType,
      bedroomsMin: option.bedroomsMin ?? null,
      bedroomsMax: option.bedroomsMax ?? null,
    });
  }

  function changeBedrooms(patch: Partial<HomeJourneyCriteria>) {
    const bedroomLed = selectedOption?.bedroomsMin !== undefined;
    update({
      ...patch,
      ...(bedroomLed ? { rentalOption: "any", propertyType: "" } : {}),
    });
  }

  function next() {
    if (step === 2 && criteria.area !== criteria.area.trim()) {
      setCriteria((current) => ({ ...current, area: current.area.trim() }));
    }
    const issue = homeJourneyStepError(step, criteria);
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
    <div ref={containerRef} data-journey-step={step} className="mx-auto w-full max-w-3xl">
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
        <h2 ref={headingRef} id="rental-step-title" tabIndex={-1} className="text-xl font-bold text-gray-950 focus:outline-none sm:text-2xl">
          {headings[step - 1]}
        </h2>

        <div className="mt-6">
          {step === 1 && (
            <fieldset>
              <legend className="sr-only">Choose a rental option</legend>
              <div className="grid gap-3 sm:grid-cols-2">
                {HOME_JOURNEY_RENTAL_OPTIONS.map((option) => (
                  <label key={option.value} className={choiceClass}>
                    <input
                      type="radio"
                      name="rent-property-type"
                      value={option.value}
                      checked={criteria.rentalOption === option.value}
                      onChange={() => chooseRentalOption(option.value)}
                      className="mt-1 size-4 accent-brand-700"
                    />
                    <span>
                      <strong className="block text-gray-950">{option.label}</strong>
                      {option.assisted && <span className="mt-1 block text-sm text-gray-600">Team-assisted</span>}
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
          )}

          {step === 2 && (
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="rent-location" className={journeyLabelClass}>Rental town</label>
                <select
                  id="rent-location"
                  className={inputClass}
                  value={criteria.location}
                  onChange={(event) => update({ location: event.target.value, area: "" })}
                >
                  <option value="">Choose a town</option>
                  {locations.map((location) => <option key={location.slug} value={location.slug}>{location.name}</option>)}
                </select>
              </div>
              <NeighbourhoodCombobox
                id="rent-area"
                label="Rental neighbourhood"
                value={criteria.area}
                options={neighbourhoods}
                disabled={!place}
                onChange={(area) => update({ area })}
              />
            </div>
          )}

          {step === 3 && (
            <fieldset>
              <legend className="sr-only">Monthly rent range in Kenyan shillings</legend>
              <div className="grid gap-4 sm:grid-cols-2">
                <BudgetInput id="rent-min-price" label="Minimum rent (KES)" value={criteria.priceMin} maximum={MAX_HOME_JOURNEY_PRICE} onChange={(priceMin) => update({ priceMin })} placeholder="25,000" />
                <BudgetInput id="rent-max-price" label="Maximum rent (KES)" value={criteria.priceMax} maximum={MAX_HOME_JOURNEY_PRICE} onChange={(priceMax) => update({ priceMax })} placeholder="60,000" />
              </div>
            </fieldset>
          )}

          {step === 4 && (
            <div className="space-y-5">
              <div className="grid gap-4 sm:grid-cols-2">
                <BedroomInput id="rent-min-beds" label="Minimum bedrooms" value={criteria.bedroomsMin} onChange={(bedroomsMin) => changeBedrooms({ bedroomsMin })} />
                <BedroomInput id="rent-max-beds" label="Maximum bedrooms" value={criteria.bedroomsMax} onChange={(bedroomsMax) => changeBedrooms({ bedroomsMax })} />
              </div>
              <fieldset>
                <legend className="mb-2 text-sm font-semibold text-gray-900">Preferences</legend>
                <div className="grid gap-2">
                  <label className="flex min-h-11 items-center gap-2.5 text-sm text-gray-800">
                    <input type="checkbox" checked={criteria.verifiedOnly} onChange={(event) => update({ verifiedOnly: event.target.checked })} className="size-4 accent-brand-700" />
                    Verified only
                  </label>
                  <label className="flex min-h-11 items-center gap-2.5 text-sm text-gray-800">
                    <input type="checkbox" checked={criteria.availableNow} onChange={(event) => update({ availableNow: event.target.checked })} className="size-4 accent-brand-700" />
                    Available now
                  </label>
                  <label className="flex min-h-11 items-center gap-2.5 text-sm text-gray-800">
                    <input type="checkbox" checked={criteria.hasTour} onChange={(event) => update({ hasTour: event.target.checked })} className="size-4 accent-brand-700" />
                    Video tour
                  </label>
                </div>
              </fieldset>
            </div>
          )}

          {step === 5 && (
            <fieldset>
              <legend className="sr-only">Choose your timing</legend>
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
              Review your rental choices before continuing.
            </p>
          )}

          {step === 6 && valid && (
            <div className="space-y-6">
              <dl className="grid gap-x-5 gap-y-3 rounded-xl bg-gray-50 p-4 text-sm sm:grid-cols-2">
                <ReviewItem label="Rental" value={selectedOption?.label ?? "Any rental home"} />
                <ReviewItem label="Location" value={[place?.name, criteria.area].filter(Boolean).join(", ")} />
                <ReviewItem label="Monthly rent" value={`${criteria.priceMin !== null ? money.format(criteria.priceMin) : "Any minimum"} to ${criteria.priceMax !== null ? money.format(criteria.priceMax) : "Any maximum"}`} />
                <ReviewItem label="Bedrooms" value={bedroomRange(criteria)} />
                <ReviewItem label="Timing" value={timelineLabels[criteria.timeline]} />
                <ReviewItem label="Preferences" value={[criteria.verifiedOnly ? "Verified" : "", criteria.availableNow ? "Available now" : "", criteria.hasTour ? "Video tour" : ""].filter(Boolean).join(", ") || "None"} />
              </dl>

              {assisted ? (
                <div className="rounded-xl border border-brand-200 bg-brand-50 p-4 text-sm leading-relaxed text-brand-950">
                  <strong className="block">Team-assisted search</strong>
                  <p className="mt-1">We do not have a direct {selectedOption?.label.toLowerCase()} filter. Send your criteria and our team will search manually.</p>
                </div>
              ) : (
                <>
                  <div className="flex flex-col gap-3 sm:flex-row">
                    <Link href={resultsHref} className="action-primary inline-flex min-h-12 flex-1 items-center justify-center gap-2 rounded-lg px-4 py-3 text-sm font-semibold">
                      <Search className="size-4" aria-hidden="true" /> See matching rentals
                    </Link>
                    <button type="button" onClick={startOver} className="inline-flex min-h-12 items-center justify-center rounded-lg border border-gray-300 px-4 py-3 text-sm font-semibold text-gray-700 hover:bg-gray-50">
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
                    buttonText="Get rental alerts"
                    className="w-full"
                  />
                </>
              )}
              <RentSearchLeadForm
                criteria={criteria}
                userName={userName}
                userEmail={userEmail}
                userPhone={userPhone}
                assistedLabel={assisted ? selectedOption?.label : undefined}
              />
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
              {step === 5 ? "Review search" : "Continue"} <ArrowRight className="size-4" aria-hidden="true" />
            </button>
          </div>
        ) : (
          <button type="button" onClick={back} className="mt-5 inline-flex min-h-11 items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-50">
            <ArrowLeft className="size-4" aria-hidden="true" /> Back to timing
          </button>
        )}
      </section>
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
