"use client";

import { type FormEvent, useId, useRef, useState } from "react";
import {
  LEASE_AGREEMENT_MAX_BYTES,
  LEASE_AGREEMENT_MIME,
  leaseAgreementPath,
} from "@/lib/landlord/lease-agreement-path";

export function LeaseAgreementControl({
  leaseId,
  agreementRevision,
}: {
  leaseId: string;
  agreementRevision: string | null;
}) {
  const inputId = useId();
  const stopTrigger = useRef<HTMLButtonElement>(null);
  const endpoint = leaseAgreementPath(leaseId);
  const [file, setFile] = useState<File | null>(null);
  const [pending, setPending] = useState<"upload" | "stop" | null>(null);
  const [revision, setRevision] = useState(agreementRevision);
  const [confirmStop, setConfirmStop] = useState(false);
  const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null);

  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file || pending) return;
    if (file.size > LEASE_AGREEMENT_MAX_BYTES) {
      setMessage({ error: true, text: "Choose a PDF that is 8 MB or smaller." });
      return;
    }

    const form = event.currentTarget;
    setPending("upload");
    setConfirmStop(false);
    setMessage(null);
    try {
      const result = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": LEASE_AGREEMENT_MIME },
        body: file,
      });
      const body = await result.json().catch(() => null);
      if (!result.ok || body?.shared !== true || typeof body.revision !== "string") {
        setMessage({
          error: true,
          text: typeof body?.error === "string"
            ? body.error
            : "The agreement could not be shared. Please try again.",
        });
        return;
      }
      form.reset();
      setFile(null);
      setRevision(body.revision);
      setMessage({ error: false, text: "Lease agreement shared." });
    } catch {
      setMessage({ error: true, text: "The agreement could not be shared. Please try again." });
    } finally {
      setPending(null);
    }
  }

  async function stopSharing() {
    if (!revision || pending) return;
    setPending("stop");
    setMessage(null);
    try {
      const result = await fetch(endpoint, {
        method: "DELETE",
        headers: { "If-Match": '"' + revision + '"' },
      });
      const body = await result.json().catch(() => null);
      if (!result.ok || body?.stopped !== true) {
        setMessage({
          error: true,
          text: typeof body?.error === "string"
            ? body.error
            : "Sharing could not be stopped. Please try again.",
        });
        return;
      }
      setRevision(null);
      setConfirmStop(false);
      setMessage({ error: false, text: "Private PDF sharing stopped." });
    } catch {
      setMessage({ error: true, text: "Sharing could not be stopped. Please try again." });
    } finally {
      setPending(null);
    }
  }

  return (
    <div className="mt-4 border-t border-gray-100 pt-4">
      {revision && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-3">
            <a className="inline-flex min-h-11 items-center rounded-md text-sm font-medium text-teal-700 underline focus-visible:ring-2 focus-visible:ring-teal-700 focus-visible:ring-offset-2" href={endpoint}>
              Download shared agreement
            </a>
            <button
              type="button"
              ref={stopTrigger}
              className="min-h-11 rounded-md text-sm font-medium text-red-700 underline focus-visible:ring-2 focus-visible:ring-red-700 focus-visible:ring-offset-2"
              disabled={Boolean(pending)}
              onClick={() => {
                setMessage(null);
                setConfirmStop(true);
              }}
            >
              Stop sharing PDF
            </button>
          </div>
          {confirmStop && (
            <div className="rounded-md border border-gray-200 p-3">
              <p className="text-sm text-gray-800">This PDF will disappear from the tenant’s lease.</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={stopSharing}
                  disabled={Boolean(pending)}
                  className="min-h-11 rounded-md bg-red-700 px-3 text-sm font-semibold text-white focus-visible:ring-2 focus-visible:ring-red-700 focus-visible:ring-offset-2"
                >
                  {pending === "stop" ? "Stopping…" : "Confirm stop sharing"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setConfirmStop(false);
                    stopTrigger.current?.focus();
                  }}
                  disabled={Boolean(pending)}
                  className="min-h-11 rounded-md border border-gray-300 px-3 text-sm font-medium text-gray-800 focus-visible:ring-2 focus-visible:ring-teal-700 focus-visible:ring-offset-2"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>
      )}
      <form className="mt-2 space-y-2" onSubmit={upload} aria-busy={pending === "upload"}>
        <label className="block text-sm font-medium text-gray-900" htmlFor={inputId}>
          {revision ? "Replace the lease agreement" : "Share the lease agreement"}
        </label>
        <p id={`${inputId}-help`} className="text-xs text-gray-600">
          The linked tenant can download this PDF in My Home. Maximum size is 8 MB.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="file"
            accept={LEASE_AGREEMENT_MIME}
            aria-describedby={`${inputId}-help`}
            id={inputId}
            className="min-h-11 max-w-full rounded-md text-sm text-gray-700 file:mr-2 file:min-h-11 file:rounded-md file:border file:border-gray-300 file:bg-white file:px-3 file:text-gray-900 focus-visible:ring-2 focus-visible:ring-teal-700 focus-visible:ring-offset-2"
            disabled={Boolean(pending)}
            required
            onChange={(event) => {
              setFile(event.target.files?.[0] ?? null);
              setMessage(null);
            }}
          />
          <button
            type="submit"
            disabled={Boolean(pending) || !file}
            className="min-h-11 rounded-md bg-teal-700 px-4 text-sm font-semibold text-white hover:bg-teal-800 focus-visible:ring-2 focus-visible:ring-teal-700 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {pending === "upload" ? "Uploading…" : revision ? "Replace PDF" : "Share PDF"}
          </button>
        </div>
        {message && (
          <p role={message.error ? "alert" : "status"} className="text-sm text-gray-800">
            {message.text}
          </p>
        )}
      </form>
    </div>
  );
}
