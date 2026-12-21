"use client";

import { useEffect, useMemo } from "react";
import { Check, MapPin } from "lucide-react";
import { NAIROBI_AREAS, PROPERTY_TYPES } from "../types";
import { useResidentialForm } from "../hooks";
import {
  isValidSalePrice,
  MIN_SALE_DESCRIPTION_LENGTH,
} from "../listing-intent";
import { FieldError, fieldErrorProps } from "../FieldError";
import { cn } from "@/lib/utils";

function areaName(area: string | null) {
  if (!area) return "";
  for (const constituency of Object.values(NAIROBI_AREAS)) {
    const match = constituency.areas.find((item) => item.id === area);
    if (match) return match.name;
  }
  return area;
}

export function SaleReview() {
  const { formData, updateFormData, validationErrors } =
    useResidentialForm(7);
  const {
    title,
    description,
    propertyType,
    area,
    bedrooms,
    bathrooms,
    salePrice,
    sizeSqft,
    sizeUnit,
    amenities,
    photos,
    landmarks,
  } = formData;
  const isLand = propertyType === "land";
  const propertyTypeLabel =
    PROPERTY_TYPES.find((type) => type.id === propertyType)?.label ||
    (isLand ? "Residential land" : "Property");
  const location = areaName(area);
  const coverPhoto =
    (photos || []).find((photo) => photo.category === "cover") ||
    (photos || []).find((photo) => photo.isCover) ||
    photos?.[0];

  function generatedTitle() {
    const prefix = isLand
      ? "Residential land"
      : `${bedrooms && bedrooms > 0 ? `${bedrooms}BR ` : ""}${propertyTypeLabel}`;
    return `${prefix} for sale${location ? ` in ${location}` : ""}`.slice(0, 60);
  }

  function generatedDescription() {
    const prefix = isLand
      ? "Residential land"
      : `${bedrooms && bedrooms > 0 ? `${bedrooms}-bedroom ` : ""}${propertyTypeLabel.toLowerCase()}`;
    const details = [
      sizeSqft
        ? `${isLand ? "Plot size" : "Size"}: ${sizeSqft.toLocaleString("en-KE")} ${sizeUnit}`
        : "",
      landmarks ? `Location details: ${landmarks}` : "",
      amenities?.length ? `Features: ${amenities.join(", ").replaceAll("_", " ")}` : "",
    ].filter((detail): detail is string => Boolean(detail));
    return [
      `Offering ${prefix} for sale${location ? ` in ${location}` : ""}.`,
      details.join(". "),
      "Interested buyers can contact the MitaSafi team to arrange a viewing and ask about the purchase process.",
    ]
      .filter(Boolean)
      .join(" ");
  }

  useEffect(() => {
    if (!title && propertyType) {
      updateFormData({ title: generatedTitle() });
    }
    // Generate the initial title only when this review step first opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const checklist = useMemo(
    () => [
      {
        checked: Boolean(title && title.trim().length >= 10 && title.length <= 60),
        label: "Sale title",
        hint: "A short title buyers can understand",
      },
      {
        checked: Boolean(
          description &&
            description.trim().length >= MIN_SALE_DESCRIPTION_LENGTH,
        ),
        label: "Buyer description",
        hint: `At least ${MIN_SALE_DESCRIPTION_LENGTH} characters`,
      },
      {
        checked: isValidSalePrice(salePrice),
        label: "Whole-KES sale price",
        hint: "Required before publishing",
      },
      {
        checked: (photos?.length || 0) >= 3,
        label: "At least 3 photos",
        hint:
          (photos?.length || 0) < 3
            ? `${3 - (photos?.length || 0)} more needed`
            : "Photo requirement met",
      },
    ],
    [title, description, salePrice, photos],
  );

  return (
    <div className="mx-auto max-w-3xl">
      <div className="mb-8 text-center">
        <h2 className="mb-2 text-2xl font-bold text-gray-900">
          Review your sale listing
        </h2>
        <p className="text-gray-500">
          Check what buyers will see before you publish.
        </p>
      </div>

      <div className="space-y-6">
        <section className="rounded-xl border border-gray-200 bg-white p-5">
          <h3 className="mb-4 font-semibold text-gray-900">
            Title and description
          </h3>
          <div className="space-y-5">
            <div>
              <div className="mb-2 flex items-center justify-between gap-3">
                <label
                  htmlFor="sale-title"
                  className="block text-sm font-medium text-gray-700"
                >
                  Listing title <span className="text-orange-500">*</span>
                </label>
                <button
                  type="button"
                  onClick={() => updateFormData({ title: generatedTitle() })}
                  className="min-h-11 text-sm font-semibold text-teal-700 hover:text-teal-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500"
                >
                  Generate title
                </button>
              </div>
              <input
                id="sale-title"
                type="text"
                value={title}
                maxLength={60}
                onChange={(event) =>
                  updateFormData({ title: event.target.value })
                }
                {...fieldErrorProps("title", validationErrors.title)}
                className="min-h-11 w-full rounded-lg border border-gray-300 bg-white px-4 py-2.5 text-gray-900 placeholder:text-gray-400 focus:border-transparent focus:outline-none focus:ring-2 focus:ring-teal-500"
              />
              <div className="mt-1 flex justify-between gap-3">
                <FieldError field="title" error={validationErrors.title} />
                <span className="ml-auto text-xs text-gray-400">
                  {title.length}/60
                </span>
              </div>
            </div>

            <div>
              <div className="mb-2 flex items-center justify-between gap-3">
                <label
                  htmlFor="sale-description"
                  className="block text-sm font-medium text-gray-700"
                >
                  Description <span className="text-orange-500">*</span>
                </label>
                <button
                  type="button"
                  onClick={() =>
                    updateFormData({ description: generatedDescription() })
                  }
                  className="min-h-11 text-sm font-semibold text-teal-700 hover:text-teal-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500"
                >
                  Generate description
                </button>
              </div>
              <textarea
                id="sale-description"
                value={description}
                rows={6}
                onChange={(event) =>
                  updateFormData({ description: event.target.value })
                }
                placeholder="Describe the property, access, title, nearby amenities, and anything buyers should know."
                {...fieldErrorProps("description", validationErrors.description)}
                className="w-full rounded-lg border border-gray-300 bg-white px-4 py-3 text-gray-900 placeholder:text-gray-400 focus:border-transparent focus:outline-none focus:ring-2 focus:ring-teal-500"
              />
              <FieldError
                field="description"
                error={validationErrors.description}
              />
            </div>
          </div>
        </section>

        <section className="overflow-hidden rounded-xl border border-gray-200 bg-white">
          <div className="border-b border-gray-200 bg-gray-50 px-5 py-4">
            <h3 className="font-semibold text-gray-900">Buyer preview</h3>
          </div>
          <div className="p-5">
            <div className="overflow-hidden rounded-xl border border-gray-200">
              {coverPhoto ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={coverPhoto.url || coverPhoto.preview}
                  alt="Listing cover preview"
                  className="h-52 w-full object-cover"
                />
              ) : (
                <div className="flex h-40 items-center justify-center bg-gray-100 text-sm text-gray-500">
                  No cover photo selected
                </div>
              )}
              <div className="space-y-3 p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <span className="mb-2 inline-block rounded-full bg-teal-50 px-2.5 py-1 text-xs font-semibold text-teal-700">
                      For sale
                    </span>
                    <h4 className="font-semibold text-gray-900">
                      {title || "Your sale listing title"}
                    </h4>
                  </div>
                  <p className="text-lg font-bold text-teal-700">
                    {isValidSalePrice(salePrice)
                      ? `KSh ${salePrice.toLocaleString("en-KE")}`
                      : "Price needed"}
                  </p>
                </div>
                <p className="flex items-center gap-1.5 text-sm text-gray-500">
                  <MapPin className="size-4" aria-hidden="true" />
                  {location || "Nairobi"}
                </p>
                <p className="text-sm text-gray-600">
                  {isLand
                    ? "Residential land"
                    : `${bedrooms || 0} bed · ${bathrooms || 0} bath`}
                  {sizeSqft
                    ? ` · ${sizeSqft.toLocaleString("en-KE")} ${sizeUnit}`
                    : ""}
                </p>
              </div>
            </div>
          </div>
        </section>

        <section className="rounded-xl border border-gray-200 bg-white p-5">
          <h3 className="mb-4 font-semibold text-gray-900">
            Publishing checklist
          </h3>
          <ul className="space-y-3">
            {checklist.map((item) => (
              <li
                key={item.label}
                className="flex items-start gap-3 rounded-lg bg-gray-50 p-3"
              >
                <span
                  className={cn(
                    "mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full",
                    item.checked
                      ? "bg-teal-100 text-teal-700"
                      : "bg-amber-100 text-amber-700",
                  )}
                >
                  {item.checked && (
                    <Check className="size-4" aria-hidden="true" />
                  )}
                </span>
                <div>
                  <p className="text-sm font-medium text-gray-900">
                    {item.label}
                    <span className="ml-2 text-xs font-normal text-gray-500">
                      {item.checked ? "Ready" : "Needed"}
                    </span>
                  </p>
                  <p className="text-xs text-gray-500">{item.hint}</p>
                </div>
              </li>
            ))}
          </ul>
          <p className="mt-4 text-sm text-gray-500">
            Publishing makes the listing visible to buyers. Buyer enquiries are
            routed to the MitaSafi team rather than showing a direct rental enquiry.
          </p>
        </section>
      </div>
    </div>
  );
}
