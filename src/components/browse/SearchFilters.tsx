"use client";

import { useRef, useTransition, type FormEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ChevronDown, SlidersHorizontal, X } from "lucide-react";
import { trackMarketplaceSignal } from "@/lib/analytics/use-analytics";
import { parseSearchBedrooms } from "@/lib/listings/search-bedrooms";
import { findPlace, places } from "@/lib/site/places";
import styles from "@/app/properties/rentals.module.css";

const propertyTypes = [
  { value: "apartment", label: "Apartment" },
  { value: "bedsitter", label: "Bedsitter" },
  { value: "studio", label: "Studio" },
  { value: "house", label: "House" },
  { value: "townhouse", label: "Townhouse" },
  { value: "villa", label: "Villa" },
  { value: "maisonette", label: "Maisonette" },
  { value: "land", label: "Land" },
];

const bedroomOptions = [
  { value: "0", label: "Studio or bedsitter" },
  { value: "1", label: "1+ bedroom" },
  { value: "2", label: "2+ bedrooms" },
  { value: "3", label: "3+ bedrooms" },
  { value: "4", label: "4+ bedrooms" },
  { value: "5", label: "5+ bedrooms" },
  { value: "6", label: "6 bedrooms" },
];

const priceOptions = [
  { value: "0-5000", label: "Up to KES 5,000" },
  { value: "0-20000", label: "Up to KES 20,000" },
  { value: "20000-40000", label: "KES 20,000–40,000" },
  { value: "40000-70000", label: "KES 40,000–70,000" },
  { value: "70000-100000", label: "KES 70,000–100,000" },
  { value: "100000-150000", label: "KES 100,000–150,000" },
  { value: "150000+", label: "KES 150,000+" },
];

const salePriceOptions = [
  { value: "0-5000000", label: "Up to KES 5 million" },
  { value: "5000000-10000000", label: "KES 5–10 million" },
  { value: "10000000-20000000", label: "KES 10–20 million" },
  { value: "20000000-50000000", label: "KES 20–50 million" },
  { value: "50000000+", label: "KES 50 million+" },
];

const sortOptions = [
  { value: "newest", label: "Newest first" },
  { value: "price_low", label: "Lowest rent" },
  { value: "price_high", label: "Highest rent" },
  { value: "popular", label: "Most viewed" },
];

const locations = places
  .map(({ name, slug }) => ({ label: name, value: slug }))
  .sort((a, b) => a.label.localeCompare(b.label, "en-KE"));

const formatRent = new Intl.NumberFormat("en-KE");

function displayRent(value: string | null | undefined) {
  if (!value || !/^\d+$/.test(value)) return null;
  const amount = Number(value);
  return Number.isSafeInteger(amount) ? amount : null;
}

interface FieldOption {
  value: string;
  label: string;
}

function FilterSelect({
  label,
  value,
  name,
  options,
  onChange,
}: {
  label: string;
  value: string;
  name: string;
  options: FieldOption[];
  onChange?: (value: string) => void;
}) {
  return (
    <label className={styles.select}>
      <span>{label}</span>
      <select
        name={name}
        {...(onChange
          ? { value, onChange: (event) => onChange(event.target.value) }
          : { defaultValue: value })}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <ChevronDown size={16} aria-hidden="true" />
    </label>
  );
}

export function SearchFilters() {
  const router = useRouter();
  const search = useSearchParams();
  const isSale = search.get("intent") === "sale";
  const residentialOnly = search.get("residential") === "1";
  const availablePropertyTypes = propertyTypes.filter(({ value }) =>
    isSale
      ? value !== "bedsitter"
      : !(residentialOnly && value === "land"),
  );
  const availablePriceOptions = isSale ? salePriceOptions : priceOptions;
  const availableSortOptions = sortOptions.map((option) => ({
    ...option,
    label: isSale
      ? option.label.replace(/rent/i, "price")
      : option.label,
  }));
  const [pending, startTransition] = useTransition();
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  const area = search.get("area");
  const location = findPlace(search.get("location") ?? undefined);
  const locationLabel = location?.name ?? area;
  const locationValue = location?.slug ?? (area ? "legacy" : "");
  const type = search.get("type") ?? "";
  const exactBedroomValue = parseSearchBedrooms(search.get("bedrooms"));
  const exactBeds = exactBedroomValue === undefined ? null : String(exactBedroomValue);
  const journeyMinBedroomValue = parseSearchBedrooms(search.get("bedroomsMin"));
  const journeyMaxBedroomValue = parseSearchBedrooms(search.get("bedroomsMax"));
  const minimumBedroomValue = parseSearchBedrooms(search.get("beds"));
  const hasJourneyBeds =
    journeyMinBedroomValue !== undefined || journeyMaxBedroomValue !== undefined;
  const beds = hasJourneyBeds
    ? "custom"
    : exactBeds
      ? "exact"
      : minimumBedroomValue !== undefined
        ? String(minimumBedroomValue)
        : "";
  const journeyBedroomsLabel =
    journeyMinBedroomValue !== undefined && journeyMaxBedroomValue !== undefined
      ? `${journeyMinBedroomValue}–${journeyMaxBedroomValue} bedrooms`
      : journeyMinBedroomValue !== undefined
        ? `${journeyMinBedroomValue}+ bedrooms`
        : `Up to ${journeyMaxBedroomValue} bedrooms`;
  const minPrice = search.get("minPrice");
  const maxPrice = search.get("maxPrice");
  const explicitRange = /^(\d+)(?:-(\d+)|\+)$/.exec(search.get("price") ?? "");
  const price =
    explicitRange?.[0] ??
    (maxPrice === "5000" && !minPrice
      ? "0-5000"
      : minPrice || maxPrice
        ? "custom"
        : "");
  const minimum = minPrice ?? explicitRange?.[1];
  const maximum = maxPrice ?? explicitRange?.[2];
  const shownMinimum = displayRent(minimum);
  const shownMaximum = displayRent(maximum);
  const customBudgetLabel = shownMaximum !== null && shownMinimum !== null && shownMinimum > 0
    ? `KES ${formatRent.format(shownMinimum)}–${formatRent.format(shownMaximum)}`
    : shownMaximum !== null
      ? `Up to KES ${formatRent.format(shownMaximum)}`
      : shownMinimum !== null
        ? `From KES ${formatRent.format(shownMinimum)}`
        : isSale
        ? "Custom price range"
        : "Custom rent range";
  const sort =
    sortOptions.find((option) => option.value === search.get("sort"))?.value ??
    "newest";
  const verified = search.get("verified") === "true";
  const available = search.get("available") === "true";
  const tour = search.get("tour") === "true";
  const keyword = search.get("q");
  const locationOptions = [
    { value: "", label: "Anywhere" },
    ...(area && !location ? [{ value: "legacy", label: area }] : []),
    ...locations,
  ];
  const typeOptions = [
    { value: "", label: "Any home type" },
    ...availablePropertyTypes,
    ...(type && !availablePropertyTypes.some((item) => item.value === type)
      ? [{ value: type, label: type.replace(/_/g, " ") }]
      : []),
  ];
  const budgetOptions = [
    { value: "", label: isSale ? "Any budget" : "Any rent" },
    ...availablePriceOptions,
    ...(price && !availablePriceOptions.some((option) => option.value === price)
      ? [{ value: price, label: customBudgetLabel }]
      : []),
  ];
  const bedsOptions = [
    { value: "", label: "Any bedrooms" },
    ...(exactBeds ? [{ value: "exact", label: `Exactly ${exactBeds}` }] : []),
    ...(hasJourneyBeds
      ? [{ value: "custom", label: journeyBedroomsLabel }]
      : []),
    ...bedroomOptions,
  ];

  function navigate(next: URLSearchParams) {
    next.delete("page");
    const query = next.toString();
    if (!isSale && query !== search.toString())
      trackMarketplaceSignal("rentals", "filter_use");
    startTransition(() =>
      router.push(query ? `/properties?${query}` : "/properties", {
        scroll: false,
      }),
    );
  }

  function update(values: Record<string, string | null>) {
    const next = new URLSearchParams(search.toString());
    for (const [key, value] of Object.entries(values)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    if (values.type === "land") {
      for (const key of ["beds", "bedrooms", "bedroomsMin", "bedroomsMax"])
        next.delete(key);
    }
    navigate(next);
  }

  function priceUpdate(value: string) {
    return {
      price: value,
      minPrice: null,
      maxPrice: null,
      currency: isSale
        ? value
          ? "KES"
          : null
        : value === "0-5000"
          ? "KES"
          : null,
    };
  }

  function clear() {
    const next = new URLSearchParams();
    if (isSale) next.set("intent", "sale");
    if (search.get("residential") === "1") next.set("residential", "1");
    dialog.current?.close();
    navigate(next);
  }

  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const nextLocation = String(data.get("location"));
    const nextPrice = String(data.get("price"));
    const nextType = String(data.get("type"));
    const nextBeds =
      isSale && nextType === "land" ? "" : String(data.get("beds") ?? "");
    update({
      ...(nextLocation !== locationValue && {
        location: nextLocation,
        area: null,
      }),
      type: nextType,
      ...(nextPrice !== price && priceUpdate(nextPrice)),
      ...(nextBeds !== beds && nextBeds !== "custom"
        ? {
            beds: nextBeds,
            bedrooms: null,
            bedroomsMin: null,
            bedroomsMax: null,
          }
        : {}),
      verified: data.has("verified") ? "true" : null,
      available: data.has("available") ? "true" : null,
      tour: data.has("tour") ? "true" : null,
    });
    dialog.current?.close();
  }

  const active: { label: string; reset: Record<string, string | null> }[] = [
    ...(locationLabel
      ? [{ label: locationLabel, reset: { location: null, area: null } }]
      : []),
    ...(type
      ? [
          {
            label:
              typeOptions.find((item) => item.value === type)?.label ?? type,
            reset: { type: null },
          },
        ]
      : []),
    ...(price
      ? [
          {
            label:
              budgetOptions.find((item) => item.value === price)?.label ??
              (isSale ? "Price range" : "Rent range"),
            reset: priceUpdate(""),
          },
        ]
      : []),
    ...(!price && search.get("currency") === "KES"
      ? [{ label: isSale ? "Price in KES" : "Rent in KES", reset: { currency: null } }]
      : []),
    ...(beds
      ? [
          {
            label:
              bedsOptions.find((item) => item.value === beds)?.label ??
              "Bedrooms",
            reset: {
              beds: null,
              bedrooms: null,
              bedroomsMin: null,
              bedroomsMax: null,
            },
          },
        ]
      : []),
    ...(verified ? [{ label: "Verified", reset: { verified: null } }] : []),
    ...(available
      ? [{ label: "Available now", reset: { available: null } }]
      : []),
    ...(tour ? [{ label: "Video tour", reset: { tour: null } }] : []),
    ...(keyword ? [{ label: keyword, reset: { q: null } }] : []),
  ];

  return (
    <section className={styles.filters} aria-label={isSale ? "Property sale filters" : "Rental filters"}>
      <div className={styles.filterRow} aria-busy={pending}>
        <div className={styles.quickFilters}>
          <FilterSelect
            name="location"
            label="Location"
            value={locationValue}
            options={locationOptions}
            onChange={(value) => update({ location: value, area: null })}
          />
          <FilterSelect
            name="type"
            label="Home type"
            value={type}
            options={typeOptions}
            onChange={(value) => update({ type: value })}
          />
          <FilterSelect
            name="price"
            label={isSale ? "Purchase budget" : "Monthly rent"}
            value={price}
            options={budgetOptions}
            onChange={(value) => update(priceUpdate(value))}
          />
        </div>
        <button
          ref={trigger}
          type="button"
          className={styles.filterButton}
          aria-label={active.length > 0 ? `Filters, ${active.length} applied` : undefined}
          aria-haspopup="dialog"
          onClick={() => {
            dialog.current?.querySelector("form")?.reset();
            dialog.current?.showModal();
          }}
        >
          <SlidersHorizontal size={17} aria-hidden="true" />{" "}
          <span>Filters</span>
          {active.length > 0 && (
            <span className={styles.filterCount} aria-hidden="true">
              {active.length}
            </span>
          )}
        </button>
        <FilterSelect
          name="sort"
          label="Sort by"
          value={sort}
          options={availableSortOptions}
          onChange={(value) =>
            update({ sort: value === "newest" ? null : value })
          }
        />
      </div>
      {active.length > 0 && (
        <ul className={styles.chips} aria-label="Active filters">
          {active.map(({ label, reset }, index) => (
            <li key={`${label}-${index}`}>
              <button
                type="button"
                onClick={() => update(reset)}
                aria-label={`Remove filter ${label}`}
              >
                <span title={label}>{label}</span>
                <X size={14} aria-hidden="true" />
              </button>
            </li>
          ))}
          <li>
            <button type="button" className={styles.clear} onClick={clear}>
              Reset search
            </button>
          </li>
        </ul>
      )}

      <dialog
        ref={dialog}
        className={styles.filterDialog}
        aria-labelledby="rental-filter-title"
        onClose={() => trigger.current?.focus()}
      >
        <form key={search.toString()} onSubmit={apply}>
          <div className={styles.dialogHeader}>
            <h2 id="rental-filter-title">{isSale ? "Filter properties for sale" : "Filter rentals"}</h2>
            <button
              type="button"
              className={styles.dialogClose}
              aria-label="Close filters"
              onClick={() => dialog.current?.close()}
            >
              <X size={21} aria-hidden="true" />
            </button>
          </div>
          <div className={styles.dialogBody}>
            <FilterSelect
              name="location"
              label="Location"
              value={locationValue}
              options={locationOptions}
            />
            <FilterSelect
              name="type"
              label="Home type"
              value={type}
              options={typeOptions}
            />
            <FilterSelect
              name="price"
              label={isSale ? "Purchase budget" : "Monthly rent"}
              value={price}
              options={budgetOptions}
            />
            {!(isSale && type === "land") && (
              <FilterSelect
                name="beds"
                label="Bedrooms"
                value={beds}
                options={bedsOptions}
              />
            )}
            <label className={styles.checkbox}>
              <input
                type="checkbox"
                name="verified"
                defaultChecked={verified}
              />{" "}
              Verified listings only
            </label>
            <label className={styles.checkbox}>
              <input
                type="checkbox"
                name="available"
                defaultChecked={available}
              />{" "}
              Available now
            </label>
            <label className={styles.checkbox}>
              <input type="checkbox" name="tour" defaultChecked={tour} /> Has a
              video tour
            </label>
          </div>
          <div className={styles.dialogFooter}>
            <button type="button" className={styles.textButton} onClick={clear}>
              Reset search
            </button>
            <button type="submit" className={styles.primary}>
              Apply filters
            </button>
          </div>
        </form>
      </dialog>
      <p className={styles.srOnly} role="status">
        {pending ? `Updating ${isSale ? "property" : "rental"} results` : ""}
      </p>
    </section>
  );
}
