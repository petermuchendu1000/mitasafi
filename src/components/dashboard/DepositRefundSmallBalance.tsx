import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { smallDepositRefundSupportPath } from "@/lib/contact/message";
import { depositRefundOnlineMinimum } from "@/lib/landlord/lease-deposit-refunds";

export function DepositRefundSmallBalance({
  side,
  statementId,
}: {
  side: "landlord" | "tenant";
  statementId: string;
}) {
  return (
    <div className="grid gap-3">
      <p>Online M-Pesa refunds start at KES {depositRefundOnlineMinimum}.</p>
      <p>
        {side === "landlord"
          ? "Ask support to check the statement and review the available ways to settle the refund."
          : "Your landlord handles the refund. Support can check the statement and help you follow up."}
      </p>
      <dl className="min-w-0 border-y border-gray-200 py-3 text-sm">
        <dt className="font-medium text-gray-600">Move-out statement reference</dt>
        <dd className="mt-1 break-all font-mono text-gray-900">{statementId}</dd>
      </dl>
      <Link
        className="inline-flex min-h-11 w-fit items-center gap-2 rounded-sm text-sm font-semibold text-brand-700 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
        href={smallDepositRefundSupportPath}
      >
        Get help with this refund <ArrowRight size={16} aria-hidden="true" />
      </Link>
    </div>
  );
}
