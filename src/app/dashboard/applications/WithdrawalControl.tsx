"use client";

import Link from "next/link";
import { useActionState, useEffect, useId, useRef, useState } from "react";
import { withdrawApplication } from "./actions";
import { applicationsPath, withdrawableApplicationStatus } from "./history";

const button =
  "inline-flex min-h-11 items-center justify-center rounded-lg border border-gray-300 px-4 text-sm font-semibold text-gray-800 hover:border-brand-600 hover:text-brand-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 disabled:opacity-60";

export function RefreshApplications({
  label = "Try again",
}: {
  label?: string;
}) {
  return (
    <button
      className={button}
      type="button"
      onClick={() => window.location.reload()}
    >
      {label}
    </button>
  );
}

export function WithdrawalControl({
  id,
  status,
}: {
  id: string;
  status: string;
}) {
  const [confirming, setConfirming] = useState(false);
  const [state, submit, pending] = useActionState(
    withdrawApplication.bind(null, id, status),
    {},
  );
  const explanationId = useId();
  const startRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const resultRef = useRef<HTMLParagraphElement>(null);
  const returnFocus = useRef(false);
  const canWithdraw = withdrawableApplicationStatus.safeParse(status).success;

  useEffect(() => {
    if (confirming) cancelRef.current?.focus();
    else if (returnFocus.current) {
      startRef.current?.focus();
      returnFocus.current = false;
    }
  }, [confirming]);

  useEffect(() => {
    if (state.withdrawn) resultRef.current?.focus();
  }, [state.withdrawn]);

  return (
    <>
      {canWithdraw &&
        !state.withdrawn &&
        state.reason !== "changed" &&
        (confirming ? (
          <form
            action={submit}
            aria-describedby={explanationId}
            className="space-y-3"
          >
            <p
              id={explanationId}
              className="text-sm leading-relaxed text-gray-700"
            >
              Withdraw this application if you no longer want the landlord to
              consider it.
            </p>
            <input type="hidden" name="withdraw" value="confirm" />
            <div className="flex flex-wrap gap-2">
              <button
                ref={cancelRef}
                className={button}
                type="button"
                disabled={pending}
                onClick={() => {
                  returnFocus.current = true;
                  setConfirming(false);
                }}
              >
                Keep application
              </button>
              <button className={button} type="submit" disabled={pending}>
                {pending ? "Withdrawing…" : "Confirm withdrawal"}
              </button>
            </div>
          </form>
        ) : (
          <button
            ref={startRef}
            className={button}
            type="button"
            onClick={() => setConfirming(true)}
          >
            Withdraw application
          </button>
        ))}
      {state.withdrawn && (
        <p
          ref={resultRef}
          tabIndex={-1}
          className="text-sm font-medium text-gray-800"
          role="status"
        >
          Application withdrawn.
        </p>
      )}
      {!pending &&
        state.error &&
        (confirming || state.reason === "changed") && (
          <div className="mt-3 space-y-2">
            <p className="text-sm text-red-800" role="alert">
              {state.error}
            </p>
            {state.reason === "sign-in" ? (
              <Link
                className={button}
                href={`/login?redirectTo=${encodeURIComponent(applicationsPath)}`}
              >
                Sign in
              </Link>
            ) : (
              <RefreshApplications label="Check latest status" />
            )}
          </div>
        )}
    </>
  );
}
