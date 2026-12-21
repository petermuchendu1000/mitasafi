"use client";

import { useState } from "react";
import { Info } from "lucide-react";
import { useResidentialForm } from "../hooks";
import { formatAmount, parseAmount } from "../utils";
import { FieldError, fieldErrorProps } from "../FieldError";
import { MAX_LISTING_SALE_PRICE } from "../listing-intent";

export function SalePricing() {
  const { formData, updateFields, validationErrors } = useResidentialForm(6);
  const [priceInput, setPriceInput] = useState(
    formatAmount(formData.salePrice),
  );
  const error = validationErrors.salePrice;

  function handlePriceChange(value: string) {
    const parsed = parseAmount(value);
    updateFields({ salePrice: parsed, currency: "KES" });
    setPriceInput(parsed === null ? "" : formatAmount(parsed));
  }

  return (
    <div className="mx-auto max-w-2xl">
      <div className="mb-8 text-center">
        <h2 className="mb-2 text-2xl font-bold text-gray-900">
          Set your sale price
        </h2>
        <p className="text-gray-500">
          Enter one clear price for buyers, in Kenyan shillings.
        </p>
      </div>

      <section className="overflow-hidden rounded-xl border border-gray-200 bg-white">
        <div className="border-b border-gray-200 bg-gray-50 px-5 py-4">
          <h3 className="font-semibold text-gray-900">Sale price</h3>
        </div>
        <div className="space-y-5 p-5">
          <div>
            <label
              htmlFor="salePrice"
              className="mb-2 block text-sm font-medium text-gray-700"
            >
              Price (KES) <span className="text-orange-500">*</span>
            </label>
            <div className="flex">
              <span className="inline-flex items-center rounded-l-lg border border-r-0 border-gray-300 bg-gray-50 px-4 text-sm font-semibold text-gray-700">
                KSh
              </span>
              <input
                id="salePrice"
                type="text"
                inputMode="numeric"
                autoComplete="off"
                value={priceInput}
                onChange={(event) => handlePriceChange(event.target.value)}
                placeholder="e.g., 8,500,000"
                {...fieldErrorProps("salePrice", error)}
                className="min-h-11 min-w-0 flex-1 rounded-r-lg border border-gray-300 bg-white px-4 py-2.5 text-gray-900 placeholder:text-gray-400 focus:z-10 focus:border-transparent focus:outline-none focus:ring-2 focus:ring-teal-500"
              />
            </div>
            <FieldError field="salePrice" error={error} />
            <p className="mt-2 text-xs text-gray-500">
              Use a whole amount up to {MAX_LISTING_SALE_PRICE.toLocaleString("en-KE")} KES.
            </p>
          </div>

          {formData.salePrice !== null && formData.salePrice > 0 && (
            <p className="rounded-lg bg-teal-50 p-3 text-sm font-semibold text-teal-800">
              Buyers will see KSh {formData.salePrice.toLocaleString("en-KE")}
            </p>
          )}

          <div className="flex gap-2 rounded-lg bg-blue-50 p-3">
            <Info className="mt-0.5 size-4 shrink-0 text-blue-600" aria-hidden="true" />
            <p className="text-sm text-blue-800">
              Buyer enquiries go to the MitaSafi team. The team will help with
              viewings and the next steps in the purchase process.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}
