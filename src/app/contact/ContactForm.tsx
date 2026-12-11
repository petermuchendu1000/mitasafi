"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { CheckCircle2, LoaderCircle } from "lucide-react";
import { buttonVariants } from "@/components/ui/Button";
import {
  contactEmailLimit,
  contactMessageLimit,
  contactMessageMin,
  contactNameLimit,
  contactSupportPrefix,
  contactTopicLabels,
  contactTopics,
  smallDepositRefundIssue,
  type ContactSupportIssue,
  type ContactTopic,
} from "@/lib/contact/message";
import { parseContactTopic } from "./topics";

const fieldClass =
  "mt-2 min-h-12 w-full rounded-lg border border-gray-300 bg-white px-3.5 py-2.5 text-base text-gray-950 placeholder:text-gray-500 focus-visible:border-brand-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700/20";
const labelClass = "block text-sm font-semibold text-gray-900";
const cardClass = "rounded-2xl border border-gray-200 bg-white p-5 sm:p-8";
const unconfirmed =
  "We couldn’t confirm that your message was received. Please try again.";

type FormResult =
  | { kind: "error"; message: string }
  | { kind: "received"; reference: string };

function responseError(status: number): string {
  switch (status) {
    case 403:
      return "Open the contact page and try again.";
    case 400:
    case 422:
      return "Check your details and try sending your message again.";
    case 409:
      return "Please try sending your message again.";
    case 413:
      return "Your message is too long. Shorten it and try again.";
    case 429:
      return "Too many messages have been sent recently. Please try again later.";
    default:
      return unconfirmed;
  }
}

export function ContactForm({
  initialTopic,
  supportIssue,
}: {
  initialTopic: ContactTopic;
  supportIssue?: ContactSupportIssue;
}) {
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<FormResult | null>(null);
  const previous = useRef<{ payload: string; requestId: string } | null>(null);
  const active = useRef<AbortController | null>(null);
  const errorRef = useRef<HTMLParagraphElement>(null);
  const receiptRef = useRef<HTMLHeadingElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const startingAgain = useRef(false);

  useEffect(
    () => () => {
      active.current?.abort();
      active.current = null;
    },
    [],
  );

  useEffect(() => {
    if (result?.kind === "error") errorRef.current?.focus();
    if (result?.kind === "received") receiptRef.current?.focus();
    if (!result && startingAgain.current) {
      startingAgain.current = false;
      nameRef.current?.focus();
    }
  }, [result]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (active.current) return;

    const form = new FormData(event.currentTarget);
    const name = String(form.get("name") ?? "").trim();
    const email = String(form.get("email") ?? "")
      .trim()
      .toLowerCase();
    const topic = supportIssue
      ? "support"
      : parseContactTopic(form.get("topic"));
    const message = String(form.get("message") ?? "").trim();
    const website = String(form.get("website") ?? "");
    if (!name) {
      setResult({ kind: "error", message: "Enter your full name." });
      return;
    }
    if (message.length < contactMessageMin) {
      setResult({
        kind: "error",
        message: `Write at least ${contactMessageMin} characters so we know how to help.`,
      });
      return;
    }

    // Keep the request ID after an uncertain result. A retry of the same
    // normalized message can pick up a receipt even if the first reply was lost.
    const fields = {
      name,
      email,
      topic,
      message,
      ...(supportIssue && { issue: supportIssue }),
      ...(website && { website }),
    };
    const payload = JSON.stringify(fields);
    const controller = new AbortController();
    active.current = controller;
    setPending(true);
    setResult(null);
    const timeout = window.setTimeout(() => controller.abort(), 15_000);
    try {
      const requestId =
        previous.current?.payload === payload
          ? previous.current.requestId
          : globalThis.crypto.randomUUID();
      previous.current = { payload, requestId };
      const response = await fetch("/api/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ requestId, ...fields }),
        signal: controller.signal,
      });
      if (active.current !== controller) return;
      if (response.status !== 202) {
        if (response.status === 409) previous.current = null;
        setResult({ kind: "error", message: responseError(response.status) });
        return;
      }
      const receipt: unknown = await response.json();
      if (active.current !== controller) return;
      const reference =
        receipt && typeof receipt === "object" && "reference" in receipt
          ? receipt.reference
          : null;
      if (reference !== requestId) {
        setResult({ kind: "error", message: unconfirmed });
        return;
      }
      previous.current = null;
      setResult({ kind: "received", reference });
    } catch {
      if (active.current === controller) {
        setResult({ kind: "error", message: unconfirmed });
      }
    } finally {
      window.clearTimeout(timeout);
      if (active.current === controller) {
        active.current = null;
        setPending(false);
      }
    }
  }

  if (result?.kind === "received") {
    return (
      <section aria-labelledby="contact-receipt" className={cardClass}>
        <CheckCircle2
          className="mb-4 h-6 w-6 text-brand-700"
          aria-hidden="true"
        />
        <h2
          ref={receiptRef}
          id="contact-receipt"
          tabIndex={-1}
          className="text-2xl font-bold text-gray-950"
        >
          Message received
        </h2>
        <p className="mt-2 leading-relaxed text-gray-600">
          Keep this reference if you follow up about your message.
        </p>
        <dl className="mt-5 border-y border-gray-200 py-4">
          <dt className="text-sm font-medium text-gray-600">Reference</dt>
          <dd className="mt-1">
            <code className="break-all text-sm text-gray-950">
              {result.reference}
            </code>
          </dd>
        </dl>
        <button
          type="button"
          className="-ml-1 mt-3 inline-flex min-h-11 items-center rounded px-1 text-sm font-semibold text-brand-700 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
          onClick={() => {
            startingAgain.current = true;
            setResult(null);
          }}
        >
          Send another message
        </button>
      </section>
    );
  }

  return (
    <form
      aria-labelledby="contact-form-heading"
      aria-busy={pending}
      className={`${cardClass} relative`}
      onSubmit={submit}
    >
      <h2 id="contact-form-heading" className="text-xl font-bold text-gray-950">
        {supportIssue ? "Send a support request" : "Send us a message"}
      </h2>
      <fieldset disabled={pending} className="mt-6 min-w-0 space-y-5">
        <div className="grid min-w-0 gap-5 sm:grid-cols-2">
          <div className="min-w-0">
            <label htmlFor="contact-name" className={labelClass}>
              Full name
            </label>
            <input
              ref={nameRef}
              id="contact-name"
              name="name"
              type="text"
              autoComplete="name"
              maxLength={contactNameLimit}
              required
              className={fieldClass}
            />
          </div>
          <div className="min-w-0">
            <label htmlFor="contact-email" className={labelClass}>
              Email address
            </label>
            <input
              id="contact-email"
              name="email"
              type="email"
              autoComplete="email"
              maxLength={contactEmailLimit}
              required
              className={fieldClass}
            />
          </div>
        </div>
        {!supportIssue && (
          <div>
            <label htmlFor="contact-topic" className={labelClass}>
              Topic
            </label>
            <select
              id="contact-topic"
              name="topic"
              defaultValue={initialTopic}
              required
              className={fieldClass}
            >
              {contactTopics.map((topic) => (
                <option key={topic} value={topic}>
                  {contactTopicLabels[topic]}
                </option>
              ))}
            </select>
          </div>
        )}
        <div>
          <label htmlFor="contact-message" className={labelClass}>
            {supportIssue ? "How can we help?" : "Message"}
          </label>
          <textarea
            id="contact-message"
            name="message"
            rows={6}
            minLength={contactMessageMin}
            maxLength={
              contactMessageLimit -
              (supportIssue ? contactSupportPrefix(supportIssue).length : 0)
            }
            aria-describedby={supportIssue ? "contact-support-note" : undefined}
            required
            className={`${fieldClass} resize-y`}
          />
          {supportIssue && (
            <p id="contact-support-note" className="mt-2 text-sm text-gray-600">
              {supportIssue === smallDepositRefundIssue
                ? "Include the reference from your move-out statement and the agreed refund amount."
                : "Leave out passwords and verification codes."}
            </p>
          )}
        </div>
        <div
          className="pointer-events-none absolute h-px w-px overflow-hidden opacity-0"
          aria-hidden="true"
        >
          <label htmlFor="contact-website">Leave this field empty</label>
          <input
            id="contact-website"
            name="website"
            autoComplete="off"
            tabIndex={-1}
          />
        </div>
        {result?.kind === "error" && (
          <p
            ref={errorRef}
            tabIndex={-1}
            role="alert"
            className="rounded-lg border border-red-200 px-3.5 py-3 text-sm leading-relaxed text-red-800"
          >
            {result.message}
          </p>
        )}
        <button
          type="submit"
          className={buttonVariants({ className: "min-h-12 w-full sm:w-auto" })}
        >
          {pending && (
            <LoaderCircle
              aria-hidden="true"
              className="h-5 w-5 motion-safe:animate-spin"
            />
          )}
          {pending ? "Sending…" : supportIssue ? "Send request" : "Send message"}
        </button>
      </fieldset>
    </form>
  );
}
