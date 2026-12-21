"use client";

import { cn } from "@/lib/utils";
import { useResidentialForm } from "../hooks";
import { RESIDENTIAL_LAND_FEATURE_IDS } from "../listing-intent";

const LAND_FEATURE_LABELS: Record<(typeof RESIDENTIAL_LAND_FEATURE_IDS)[number], string> = {
  road_access: "Road access",
  water_nearby: "Water nearby",
  electricity_nearby: "Electricity nearby",
  fenced: "Fenced",
  title_deed_available: "Title deed available",
  ready_for_development: "Ready for development",
};

export function LandAmenities() {
  const { formData, updateFields } = useResidentialForm(4);
  const selected = formData.amenities || [];

  function toggle(feature: string) {
    updateFields({
      amenities: selected.includes(feature)
        ? selected.filter((item) => item !== feature)
        : [...selected, feature],
    });
  }

  return (
    <div className="mx-auto max-w-2xl">
      <div className="mb-8 text-center">
        <h2 className="mb-2 text-2xl font-bold text-gray-900">
          Highlight the plot
        </h2>
        <p className="text-gray-500">
          Select only the features that apply to this land.
        </p>
      </div>

      <section className="rounded-xl border border-gray-200 bg-white p-5">
        <div
          role="group"
          aria-label="Land features"
          className="grid gap-3 sm:grid-cols-2"
        >
          {RESIDENTIAL_LAND_FEATURE_IDS.map((featureId) => {
            const active = selected.includes(featureId);
            return (
              <button
                key={featureId}
                type="button"
                aria-pressed={active}
                onClick={() => toggle(featureId)}
                className={cn(
                  "min-h-11 rounded-lg border-2 px-4 py-3 text-left text-sm font-medium transition-all",
                  "focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 focus-visible:ring-offset-2",
                  active
                    ? "border-teal-600 bg-teal-50 text-teal-700"
                    : "border-gray-200 bg-white text-gray-700 hover:border-gray-300",
                )}
              >
                {LAND_FEATURE_LABELS[featureId]}
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
}
