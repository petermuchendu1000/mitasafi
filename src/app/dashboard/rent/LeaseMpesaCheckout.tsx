"use client";

import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Smartphone } from "lucide-react";
import { z } from "zod";
import { leaseDepositReceiptPath } from "@/lib/landlord/lease-deposits";
import {
  utilityPaymentMax,
  utilityReceiptPath,
} from "@/lib/landlord/utility-invoices";
import { formatRentAmount } from "./rent-display";
import styles from "./utilities/utilities.module.css";

const paymentTarget = {
  utility: {
    path: "/api/payments/utilities",
    key: "invoiceId",
    receipt: utilityReceiptPath,
  },
  deposit: {
    path: "/api/payments/deposits",
    key: "leaseId",
    receipt: leaseDepositReceiptPath,
  },
} as const;

type PaymentKind = keyof typeof paymentTarget;

const payment = z.object({
  success: z.literal(true),
  quote: z
    .object({
      amount: z.number().min(1).max(utilityPaymentMax),
      currency: z.literal("KES"),
    })
    .nullable(),
  attempt: z
    .object({
      id: z.string().uuid(),
      status: z.enum([
        "starting",
        "pending",
        "confirmed",
        "failed",
        "cancelled",
        "expired",
        "review",
      ]),
      amount: z.number().min(1).max(utilityPaymentMax),
      receipt: z.string().nullish(),
    })
    .nullable(),
  unavailableReason: z.string().optional(),
});
type Payment = z.infer<typeof payment>;
type PaymentStatus = NonNullable<Payment["attempt"]>["status"];

const messages: Record<PaymentStatus, string> = {
  starting: "Your payment request is starting.",
  pending: "Check your phone and approve the M-Pesa prompt.",
  confirmed: "Payment received.",
  failed: "The payment didn’t go through.",
  cancelled: "The payment was cancelled.",
  expired: "The M-Pesa prompt expired.",
  review:
    "We’re checking this payment. Keep your M-Pesa message if you were charged.",
};

async function requestPayment(
  target: (typeof paymentTarget)[PaymentKind],
  id: string,
  details?: { amount: number; phoneNumber: string },
) {
  const record = { [target.key]: id };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const response = await fetch(
      details ? target.path : `${target.path}?${new URLSearchParams(record)}`,
      {
        cache: "no-store",
        signal: controller.signal,
        ...(details && {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...record, ...details }),
        }),
      },
    );
    const value: unknown = await response.json();
    const parsed = payment.safeParse(value);
    if (!response.ok || !parsed.success) throw new Error("Payment unavailable");
    return parsed.data;
  } finally {
    clearTimeout(timer);
  }
}

export function LeaseMpesaCheckout({
  kind,
  id,
  amount,
  processing,
}: {
  kind: PaymentKind;
  id: string;
  amount: number;
  processing: boolean;
}) {
  const target = paymentTarget[kind];
  const router = useRouter();
  const active = useRef(false);
  const [opened, setOpened] = useState(false);
  const [phone, setPhone] = useState("");
  const [data, setData] = useState<Payment | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string>();
  const status = data?.attempt?.status;
  const pending = status === "starting" || status === "pending";

  async function refresh() {
    if (active.current) return;
    active.current = true;
    setChecking(true);
    setError(undefined);
    try {
      const next = await requestPayment(target, id);
      setData(next);
      if (next.attempt?.status === "confirmed") router.refresh();
    } catch {
      setError("Couldn’t check the payment. Try checking the status again.");
    } finally {
      active.current = false;
      setChecking(false);
    }
  }

  useEffect(() => {
    if (!opened || !pending) return;
    let closed = false;
    let rounds = 0;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      if (!active.current) {
        active.current = true;
        try {
          const next = await requestPayment(target, id);
          if (closed) return;
          setData(next);
          if (next.attempt?.status === "confirmed") router.refresh();
          if (
            next.attempt?.status !== "pending" &&
            next.attempt?.status !== "starting"
          )
            return;
        } catch {
          // Leave an explicit status check available during a connection loss.
        } finally {
          active.current = false;
        }
      }
      rounds++;
      if (!closed && rounds < 24) timer = setTimeout(poll, 5_000);
    }
    timer = setTimeout(poll, 5_000);
    return () => {
      closed = true;
      clearTimeout(timer);
    };
  }, [target, id, opened, pending, router]);

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (active.current || data?.quote?.amount !== amount) return;
    const phoneNumber = phone.trim().replace(/[ ()-]/g, "");
    if (!/^(0|\+?254)[17]\d{8}$/.test(phoneNumber)) {
      setError("Enter a valid Kenyan M-Pesa number.");
      return;
    }
    active.current = true;
    setChecking(true);
    setError(undefined);
    try {
      const next = await requestPayment(target, id, {
        amount,
        phoneNumber,
      });
      setData(next);
      if (next.attempt?.status === "confirmed") router.refresh();
    } catch {
      setData(null);
      setError(
        "We couldn’t confirm whether the prompt was sent. Check payment status before trying again.",
      );
    } finally {
      active.current = false;
      setChecking(false);
    }
  }

  if (!opened)
    return (
      <button
        type="button"
        className={styles.primary}
        onClick={() => {
          setOpened(true);
          void refresh();
        }}
      >
        <Smartphone size={16} aria-hidden="true" />{" "}
        {processing ? "Check payment" : "Pay by M-Pesa"}
      </button>
    );

  const payable =
    !pending &&
    status !== "review" &&
    status !== "confirmed" &&
    data?.quote?.amount === amount;
  const staleAmount = data?.quote && data.quote.amount !== amount;
  return (
    <div className={styles.checkout}>
      {status && <p role="status">{messages[status]}</p>}
      {status === "review" && (
        <Link className={styles.link} href="/contact">
          Contact support
        </Link>
      )}
      {!status && data?.unavailableReason && <p>{data.unavailableReason}</p>}
      {staleAmount && (
        <p role="alert">
          The amount has changed. Refresh this page before paying.
        </p>
      )}
      {error && (
        <p className={styles.alert} role="alert">
          {error}
        </p>
      )}
      {status === "confirmed" ? (
        <a className={styles.link} href={target.receipt(id)}>
          View receipt
        </a>
      ) : payable ? (
        <form className={styles.payForm} onSubmit={send}>
          <label>
            M-Pesa number
            <input
              required
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              maxLength={24}
              value={phone}
              placeholder="07XX XXX XXX"
              onChange={(event) => {
                setPhone(event.target.value);
                setError(undefined);
              }}
            />
          </label>
          <button type="submit" className={styles.primary} disabled={checking}>
            {checking
              ? "Requesting…"
              : `Send prompt for ${formatRentAmount(amount)}`}
          </button>
        </form>
      ) : (
        <button
          type="button"
          className={styles.link}
          onClick={() => void refresh()}
          disabled={checking}
        >
          {checking ? "Checking…" : "Check payment status"}
        </button>
      )}
    </div>
  );
}
