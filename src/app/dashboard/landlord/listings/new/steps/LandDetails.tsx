"use client";

import { Info } from "lucide-react";
import { useResidentialForm } from "../hooks";

export function LandDetails() {
  const { formData, updateFields } = useResidentialForm(3);

  return (
    <div className="mx-auto max-w-2xl">
      <div className="mb-8 text-center">
        <h2 className="mb-2 text-2xl font-bold text-gray-900">
          Tell us about the land
        </h2>
        <p className="text-gray-500">
          Add the plot size and help buyers understand the property.
        </p>
      </div>

      <section className="overflow-hidden rounded-xl border border-gray-200 bg-white">
        <div className="border-b border-gray-200 bg-gray-50 px-5 py-4">
          <h3 className="font-semibold text-gray-900">Plot size</h3>
        </div>
        <div className="space-y-5 p-5">
          <div>
            <label
              htmlFor="landSize"
              className="mb-2 block text-sm font-medium text-gray-700"
            >
              Size (optional)
            </label>
            <div className="flex">
              <input
                id="landSize"
                type="number"
                min={1}
                step={1}
                value={formData.sizeSqft ?? ""}
                onChange={(event) =>
                  updateFields({
                    sizeSqft: event.target.value
                      ? Number.parseInt(event.target.value, 10)
                      : null,
                  })
                }
                placeholder="e.g., 6000"
                className="min-h-11 min-w-0 flex-1 rounded-l-lg border border-r-0 border-gray-300 bg-white px-4 py-2.5 text-gray-900 placeholder:text-gray-400 focus:z-10 focus:border-transparent focus:outline-none focus:ring-2 focus:ring-teal-500"
              />
              <label htmlFor="landSizeUnit" className="sr-only">
                Size unit
              </label>
              <select
                id="landSizeUnit"
                value={formData.sizeUnit}
                onChange={(event) =>
                  updateFields({
                    sizeUnit: event.target.value as "sqft" | "sqm",
                  })
                }
                className="min-h-11 rounded-r-lg border border-gray-300 bg-gray-50 px-3 text-sm font-medium text-gray-700 focus:border-transparent focus:outline-none focus:ring-2 focus:ring-teal-500"
              >
                <option value="sqft">sq ft</option>
                <option value="sqm">sq m</option>
              </select>
            </div>
          </div>

          <div className="flex gap-2 rounded-lg bg-blue-50 p-3">
            <Info className="mt-0.5 size-4 shrink-0 text-blue-600" aria-hidden="true" />
            <p className="text-sm text-blue-800">
              Bedrooms, bathrooms, floor levels, year built, and furnishing are
              not applied to residential land. Use the description to explain
              access, title, zoning, and other purchase details.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}
