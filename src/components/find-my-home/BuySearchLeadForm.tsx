"use client";

import { useState, type FormEvent } from "react";
import { CheckCircle2, Loader2, Send } from "lucide-react";
import type { HomeJourneyCriteria } from "@/lib/find-my-home/criteria";
import { submitSearchLead } from "@/lib/find-my-home/search-lead";

interface BuySearchLeadFormProps {
  criteria: HomeJourneyCriteria;
  userName?: string;
  userEmail?: string;
  userPhone?: string;
}

const fieldClass =
  "min-h-12 w-full rounded-lg border border-gray-300 bg-white px-3 text-base text-gray-950 placeholder:text-gray-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700";
const labelClass = "mb-1.5 block text-sm font-semibold text-gray-900";

export function BuySearchLeadForm({
  criteria,
  userName = "",
  userEmail = "",
  userPhone = "",
}: BuySearchLeadFormProps) {
  const [name, setName] = useState(userName);
  const [email, setEmail] = useState(userEmail);
  const [phone, setPhone] = useState(userPhone);
  const [helpTopic, setHelpTopic] = useState("viewing");
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reference, setReference] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    if (!email.trim() && !phone.trim()) {
      setError("Add an email address or phone number so the buying team can reply.");
      return;
    }
    setPending(true);
    setError(null);
    const result = await submitSearchLead({
      intent: "sale",
      criteria: { ...criteria, intent: "sale", purchaseHelp: helpTopic },
      name,
      email,
      phone,
      message,
    });
    if (result.ok) setReference(result.reference);
    else setError(result.error);
    setPending(false);
  }

  if (reference) {
    return (
      <div className="rounded-xl border border-brand-200 bg-brand-50 p-5 text-brand-950" role="status">
        <CheckCircle2 className="mb-3 size-6 text-brand-700" aria-hidden="true" />
        <h2 className="text-lg font-semibold">Your buying request is with the MitaSafi team</h2>
        <p className="mt-2 text-sm leading-relaxed text-brand-900">
          We’ll contact you about your purchase criteria and the help you selected.
          This is private, does not contact the seller and is not a purchase offer.
        </p>
      </div>
    );
  }

  return (
    <form
      aria-label="Purchase search request"
      className="space-y-4 rounded-xl border border-gray-200 bg-white p-5"
      onSubmit={submit}
      aria-busy={pending}
    >
      <div>
        <h2 className="text-lg font-semibold text-gray-950">Talk to our buying team</h2>
        <p className="mt-1 text-sm leading-relaxed text-gray-600">
          Send your purchase criteria privately and choose the buying help you need.
          We will not contact the seller or submit an offer for you.
        </p>
      </div>
      <div>
        <label htmlFor="buy-lead-name" className={labelClass}>Your name</label>
        <input
          id="buy-lead-name"
          name="name"
          autoComplete="name"
          required
          minLength={2}
          maxLength={120}
          value={name}
          onChange={(event) => setName(event.target.value)}
          className={fieldClass}
        />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="buy-lead-email" className={labelClass}>Email address</label>
          <input
            id="buy-lead-email"
            name="email"
            type="email"
            autoComplete="email"
            maxLength={254}
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            className={fieldClass}
            placeholder="you@example.com"
          />
        </div>
        <div>
          <label htmlFor="buy-lead-phone" className={labelClass}>Phone number</label>
          <input
            id="buy-lead-phone"
            name="phone"
            type="tel"
            autoComplete="tel"
            maxLength={32}
            value={phone}
            onChange={(event) => setPhone(event.target.value)}
            className={fieldClass}
            placeholder="07…"
          />
        </div>
      </div>
      <p className="text-xs text-gray-500">Provide at least one contact method so we can reply.</p>
      <div>
        <label htmlFor="buy-lead-help" className={labelClass}>What do you need help with?</label>
        <select
          id="buy-lead-help"
          name="purchaseHelp"
          value={helpTopic}
          onChange={(event) => setHelpTopic(event.target.value)}
          className={fieldClass}
        >
          <option value="viewing">Arrange a viewing</option>
          <option value="documents">Check ownership documents</option>
          <option value="process">Understand the purchase process</option>
          <option value="compare">Compare homes or land</option>
        </select>
      </div>
      <div>
        <label htmlFor="buy-lead-message" className={labelClass}>
          Purchase question <span className="font-normal text-gray-500">(optional)</span>
        </label>
        <textarea
          id="buy-lead-message"
          name="message"
          rows={3}
          maxLength={2000}
          value={message}
          onChange={(event) => setMessage(event.target.value)}
          className={`${fieldClass} py-3`}
          placeholder="Ask about a viewing, ownership documents or the next purchase steps."
        />
      </div>
      {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      <button
        type="submit"
        disabled={pending}
        className="action-primary inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold disabled:opacity-60"
      >
        {pending ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <Send className="size-4" aria-hidden="true" />}
        {pending ? "Sending buying request…" : "Send my buying request"}
      </button>
      <p className="text-xs leading-relaxed text-gray-500">
        Do not include identity documents, payment details or other sensitive information.
      </p>
    </form>
  );
}

export default BuySearchLeadForm;
