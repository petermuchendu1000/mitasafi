/**
 * SpendSummary
 *
 * Shows the customer's spending stats: this month's total, payment count,
 * pending payments, and all-time total. Clean card design.
 */

import { formatCurrency } from "@/lib/utils";
import type { SpendSummary as SpendSummaryData } from "@/lib/services/dashboard";

interface SpendSummaryProps {
  data: SpendSummaryData;
}

export function SpendSummary({ data }: SpendSummaryProps) {
  const payments = new Intl.NumberFormat("en-KE");

  return (
    <section className="min-w-0 border-y border-gray-200 bg-white p-5" aria-labelledby="service-spending-title">
      <h2 className="text-lg font-semibold text-gray-900" id="service-spending-title">Spending</h2>
      <dl className="mt-3 divide-y divide-gray-200 text-sm">
        <div className="flex flex-wrap justify-between gap-x-4 gap-y-1 py-3">
          <dt className="text-gray-700">Paid this month</dt>
          <dd className="font-semibold tabular-nums">{formatCurrency(data.spent_this_month)}</dd>
        </div>
        {data.payments_this_month > 0 && (
          <div className="flex flex-wrap justify-between gap-x-4 gap-y-1 py-3">
            <dt className="text-gray-700">Payments this month</dt>
            <dd className="font-semibold tabular-nums">{payments.format(data.payments_this_month)}</dd>
          </div>
        )}
        {data.pending_payments > 0 && (
          <div className="flex flex-wrap justify-between gap-x-4 gap-y-1 py-3">
            <dt className="text-gray-700">Pending payments</dt>
            <dd className="font-semibold tabular-nums text-amber-900">{payments.format(data.pending_payments)}</dd>
          </div>
        )}
        <div className="flex flex-wrap justify-between gap-x-4 gap-y-1 pt-3">
          <dt className="text-gray-700">All-time total</dt>
          <dd className="font-semibold tabular-nums">{formatCurrency(data.total_spent)}</dd>
        </div>
      </dl>
    </section>
  );
}
