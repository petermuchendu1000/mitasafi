"use client";

import { LeaseMpesaCheckout } from "../LeaseMpesaCheckout";

export function UtilityCheckout({
  invoiceId,
  invoiceAmount,
  processing,
}: {
  invoiceId: string;
  invoiceAmount: number;
  processing: boolean;
}) {
  return (
    <LeaseMpesaCheckout
      kind="utility"
      id={invoiceId}
      amount={invoiceAmount}
      processing={processing}
    />
  );
}
