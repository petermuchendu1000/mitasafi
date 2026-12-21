"use client";

import { useState, type FormEvent } from "react";
import { CheckCircle2, Loader2, Send } from "lucide-react";
import type { ListingIntent } from "@/lib/listings/intent";

interface HomeJourneyLeadFormProps {
  leadType: "search" | "property";
  intent: ListingIntent;
  criteria: Record<string, unknown>;
  listingId?: string;
  listingTitle?: string;
  userName?: string;
  userEmail?: string;
  userPhone?: string;
  className?: string;
}

const fieldClass =
  "min-h-12 w-full rounded-lg border border-gray-300 bg-white px-3 text-base text-gray-950 placeholder:text-gray-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700";

export function HomeJourneyLeadForm({
  leadType,
  intent,
  criteria,
  listingId,
  listingTitle,
  userName = "",
  userEmail = "",
  userPhone = "",
  className,
}: HomeJourneyLeadFormProps) {
  const [name, setName] = useState(userName);
  const [email, setEmail] = useState(userEmail);
  const [phone, setPhone] = useState(userPhone);
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reference, setReference] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    if (!email.trim() && !phone.trim()) {
      setError("Add an email address or phone number so the team can reply.");
      return;
    }
    setPending(true);
    setError(null);
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 15_000);
    try {
      const response = await fetch("/api/home-journey/leads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          lead_type: leadType,
          intent,
          listing_id: listingId ?? null,
          name,
          email: email || null,
          phone: phone || null,
          message: message || null,
          criteria: { ...criteria, intent },
        }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        setError(
          typeof data?.error === "string"
            ? data.error
            : "We couldn’t send your request. Try again.",
        );
        return;
      }
      setReference(typeof data?.reference === "string" ? data.reference : "sent");
    } catch {
      setError("We couldn’t send your request. Check your connection and try again.");
    } finally {
      window.clearTimeout(timeout);
      setPending(false);
    }
  }

  if (reference) {
    return (
      <div
        className={`rounded-xl border border-brand-200 bg-brand-50 p-5 text-brand-950 ${className ?? ""}`}
        role="status"
      >
        <CheckCircle2 className="mb-3 size-6 text-brand-700" aria-hidden="true" />
        <h2 className="text-lg font-semibold">Your request is with the MitaSafi team</h2>
        <p className="mt-2 text-sm leading-relaxed text-brand-900">
          We’ll use the contact details you provided to follow up
          {listingTitle ? ` about ${listingTitle}` : " about your home search"}.
          Your request is private and is not a rental application.
        </p>
      </div>
    );
  }

  return (
    <form
      className={`space-y-4 rounded-xl border border-gray-200 bg-white p-5 ${className ?? ""}`}
      onSubmit={submit}
      aria-busy={pending}
    >
      <div>
        <h2 className="text-lg font-semibold text-gray-950">
          {leadType === "property"
            ? "Ask the team about this property"
            : "Would you like help with your search?"}
        </h2>
        <p className="mt-1 text-sm leading-relaxed text-gray-600">
          Send your criteria privately to the MitaSafi team. This does not contact
          the landlord or submit a rental application.
        </p>
      </div>
      <div>
        <label htmlFor={`lead-name-${leadType}`} className="mb-1.5 block text-sm font-semibold text-gray-900">
          Your name
        </label>
        <input
          id={`lead-name-${leadType}`}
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
          <label htmlFor={`lead-email-${leadType}`} className="mb-1.5 block text-sm font-semibold text-gray-900">
            Email <span className="font-normal text-gray-500">(or phone)</span>
          </label>
          <input
            id={`lead-email-${leadType}`}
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
          <label htmlFor={`lead-phone-${leadType}`} className="mb-1.5 block text-sm font-semibold text-gray-900">
            Phone <span className="font-normal text-gray-500">(or email)</span>
          </label>
          <input
            id={`lead-phone-${leadType}`}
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
      <div>
        <label htmlFor={`lead-message-${leadType}`} className="mb-1.5 block text-sm font-semibold text-gray-900">
          Anything else? <span className="font-normal text-gray-500">(optional)</span>
        </label>
        <textarea
          id={`lead-message-${leadType}`}
          name="message"
          rows={3}
          maxLength={2000}
          value={message}
          onChange={(event) => setMessage(event.target.value)}
          className={`${fieldClass} py-3`}
          placeholder={leadType === "property" ? "Ask about a viewing, documents or next steps." : "Tell us what would make a home right for you."}
        />
      </div>
      {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      <button
        type="submit"
        disabled={pending}
        className="action-primary inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold disabled:opacity-60"
      >
        {pending ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <Send className="size-4" aria-hidden="true" />}
        {pending ? "Sending…" : leadType === "property" ? "Send to the property team" : "Send to the home team"}
      </button>
      <p className="text-xs leading-relaxed text-gray-500">
        By sending, you ask MitaSafi to contact you about this request. Do not
        include identity documents, payment details or other sensitive information.
      </p>
    </form>
  );
}

export default HomeJourneyLeadForm;
