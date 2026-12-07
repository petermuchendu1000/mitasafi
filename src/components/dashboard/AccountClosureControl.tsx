"use client";

import {
  useEffect,
  useId,
  useRef,
  useState,
  useTransition,
  type FormEvent,
} from "react";
import { ERASURE_SLA_HOURS } from "@/lib/erasure/queue";
import type { AccountErasureRequest } from "@/lib/erasure/request-status";

type ClosureResult = { success: boolean; error?: string };

type Props = {
  request: AccountErasureRequest | null;
  requestAction: (confirmation: string) => Promise<ClosureResult>;
  buttonLabel?: string;
};

const dateFormat = new Intl.DateTimeFormat("en-KE", {
  dateStyle: "long",
  timeZone: "Africa/Nairobi",
});

const buttonStyle =
  "inline-flex min-h-[44px] items-center justify-center rounded-lg border px-3 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50";

export function AccountClosureControl({
  request,
  requestAction,
  buttonLabel = "Request account closure",
}: Props) {
  const [showDialog, setShowDialog] = useState(false);
  const [confirmation, setConfirmation] = useState("");
  const [error, setError] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [pending, startTransition] = useTransition();
  const title = useId();
  const description = useId();
  const input = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const status = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    if (showDialog) heading.current?.focus();
  }, [showDialog]);

  useEffect(() => {
    if (submitted) status.current?.focus();
  }, [submitted]);

  function close() {
    setShowDialog(false);
    setConfirmation("");
    setError("");
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || confirmation !== "DELETE") return;

    setError("");
    startTransition(async () => {
      try {
        const result = await requestAction(confirmation);
        if (result.success) {
          dialog.current?.close();
          setSubmitted(true);
        } else {
          setError(
            result.error ?? "Couldn’t submit your request. Please try again.",
          );
        }
      } catch {
        setError("Couldn’t confirm your request. Please try again.");
      }
    });
  }

  if (request?.requested || submitted) {
    const requestedAt = request?.requestedAt;
    return (
      <p
        ref={status}
        role="status"
        tabIndex={-1}
        className="text-sm leading-relaxed text-gray-700"
      >
        <strong className="block text-gray-900">Request received</strong>
        You asked to close this account
        {requestedAt ? (
          <>
            {" on "}
            <time dateTime={requestedAt}>
              {dateFormat.format(new Date(requestedAt))}
            </time>
          </>
        ) : null}
        . Our team will review your request.
      </p>
    );
  }

  if (!request) {
    return (
      <p role="status" className="text-sm text-gray-700">
        Couldn’t load your request status. Refresh this page to try again.
      </p>
    );
  }

  return (
    <div className="grid gap-3">
      <p className="text-sm leading-relaxed text-gray-600">
        You can still use your account while we review your request.
      </p>
      <button
        type="button"
        className={`${buttonStyle} justify-self-start border-red-300 text-red-700 hover:bg-red-50`}
        onClick={() => {
          dialog.current?.showModal();
          setShowDialog(true);
        }}
      >
        {buttonLabel}
      </button>
      <dialog
        ref={dialog}
        aria-labelledby={title}
        aria-describedby={description}
        onClose={close}
        onCancel={(event) => {
          if (pending) event.preventDefault();
        }}
        className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-xl border border-gray-200 bg-white p-5 text-gray-900 backdrop:bg-black/[0.45] sm:p-6"
      >
        <h2
          id={title}
          ref={heading}
          tabIndex={-1}
          className="text-lg font-semibold"
        >
          Request account closure?
        </h2>
        <p
          id={description}
          className="mt-2 text-sm leading-relaxed text-gray-700"
        >
          Our team will review your request within {ERASURE_SLA_HOURS} hours.
          Once your account is closed, you’ll lose access to it. We keep some
          records, such as shared bookings and payments.
        </p>
        {showDialog && (
          <form
            onSubmit={submit}
            aria-busy={pending}
            className="mt-4 grid gap-3"
          >
            <label htmlFor={input} className="text-sm font-semibold">
              Type DELETE to confirm
            </label>
            <input
              id={input}
              type="text"
              value={confirmation}
              required
              maxLength={6}
              onChange={(event) => setConfirmation(event.target.value)}
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              readOnly={pending}
              className="min-h-[44px] w-full rounded-lg border border-gray-300 px-3 text-base focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
            />
            {error && (
              <p role="alert" className="text-sm text-red-700">
                {error}
              </p>
            )}
            <div className="mt-1 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                disabled={pending}
                onClick={() => dialog.current?.close()}
                className={`${buttonStyle} border-gray-300 text-gray-700 hover:bg-gray-50`}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={pending || confirmation !== "DELETE"}
                className={`${buttonStyle} border-red-700 bg-red-700 text-white hover:bg-red-800 focus-visible:outline-red-700`}
              >
                {pending ? "Sending…" : "Send request"}
              </button>
            </div>
          </form>
        )}
      </dialog>
    </div>
  );
}
