/**
 * Listing contact card.
 *
 * Shows who listed the home, a link to their other homes, and the landlord's
 * number with the last four digits hidden until the enquirer gives their own
 * name and number.
 *
 * The gate is real, not decorative. `landlord.phone_mask` is the only form of
 * the number this component ever receives: profiles is readable only by its
 * owner under RLS, profiles_public carries no phone, and the mask is built on
 * the server (landlordContactFacts in lib/listings/get-listing.ts). Nothing in
 * the page source, the React payload or devtools holds the full number. It
 * arrives from POST /api/inquiries with reveal_contact set, once the lead row
 * is written. Do not "simplify" this by passing the whole number down and
 * slicing it here.
 */

"use client";

import { useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { User, Shield, ArrowRight, Phone, MessageCircle } from "lucide-react";
import { cn } from "@/lib/utils";
import { toE164Kenyan } from "@/lib/listings/phone";
import type { LandlordInfo } from "@/lib/listings/types";

interface ListingLandlordProps {
  landlord: LandlordInfo | undefined;
  listingId: string;
  className?: string;
}

interface Revealed {
  phone: string | null;
  whatsapp: string | null;
}

export function ListingLandlord({
  landlord,
  listingId,
  className,
}: ListingLandlordProps) {
  const [asking, setAsking] = useState(false);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [revealed, setRevealed] = useState<Revealed | null>(null);

  const displayName = landlord?.full_name
    ? maskName(landlord.full_name)
    : "Property owner";

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!landlord) return;

    if (!name.trim()) {
      setError("Please enter your name.");
      return;
    }
    if (!toE164Kenyan(phone)) {
      setError("Please enter a Kenyan mobile number, like 0712 345 678.");
      return;
    }

    setSending(true);
    setError(null);
    try {
      const response = await fetch("/api/inquiries", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          listing_id: listingId,
          landlord_id: landlord.id,
          name: name.trim(),
          phone: toE164Kenyan(phone),
          reveal_contact: true,
          source: "listing_page",
        }),
      });
      const result = await response.json();

      if (!response.ok) {
        setError(result?.error || "Something went wrong. Please try again.");
        return;
      }
      if (!result.landlord_phone) {
        setError(
          "This landlord has no number on file. Send an enquiry instead.",
        );
        return;
      }
      setRevealed({
        phone: result.landlord_phone,
        whatsapp: result.landlord_whatsapp ?? null,
      });
    } catch {
      setError("Could not reach the server. Please try again.");
    } finally {
      setSending(false);
    }
  }

  return (
    <div className={cn("space-y-3", className)}>
      <section
        className="overflow-hidden rounded-xl border border-gray-200 bg-white"
        aria-labelledby="listed-by-heading"
      >
        {/* Header */}
        <div className="relative bg-brand-800 px-4 pb-10 pt-4 text-white">
          <p className="text-[0.7rem] font-semibold uppercase tracking-[0.12em] text-brand-200">
            Listed by
          </p>
          {/*
            !text-white, not text-white. HomePage.module.css carries
            `.home main h2 { color: var(--ink) }`, and this card renders inside
            that wrapper on the listing page. A descendant selector of two
            classes and two elements outranks a single utility class, so plain
            text-white loses and the name renders near-black on the teal,
            unreadable. Verified in the browser: with text-white the computed
            colour was still rgb(17, 24, 39).
          */}
          <h2
            id="listed-by-heading"
            className="mt-1 text-lg font-semibold !text-white"
          >
            {displayName}
          </h2>
          {landlord?.is_verified && (
            <p className="mt-1 flex items-center gap-1 text-xs text-brand-100">
              <Shield className="h-3 w-3" aria-hidden="true" />
              Verified landlord
            </p>
          )}

          {/* Badge, overlapping the header edge */}
          <div className="absolute -bottom-6 right-4 h-12 w-12 overflow-hidden rounded-full border-2 border-white bg-brand-50">
            {landlord?.avatar_url ? (
              <Image
                src={landlord.avatar_url}
                alt=""
                fill
                className="object-cover"
                sizes="48px"
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center">
                <User className="h-5 w-5 text-brand-700" aria-hidden="true" />
              </div>
            )}
          </div>
        </div>

        <div className="space-y-4 px-4 pb-4 pt-4">
          {landlord && landlord.other_listings > 0 && (
            <Link
              href={`/landlords/${landlord.id}`}
              className="flex min-h-[44px] items-center justify-between gap-2 text-sm font-medium text-brand-700 hover:underline"
            >
              <span>
                See {landlord.other_listings} other{" "}
                {landlord.other_listings === 1 ? "home" : "homes"} from this
                landlord
              </span>
              <ArrowRight className="h-4 w-4 flex-none" aria-hidden="true" />
            </Link>
          )}

          {revealed ? (
            <div className="space-y-2">
              <p className="text-[0.7rem] font-semibold uppercase tracking-[0.12em] text-gray-500">
                Landlord number
              </p>
              <a
                href={`tel:${revealed.phone}`}
                className="flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-brand-800 px-4 text-base font-semibold text-white"
              >
                <Phone className="h-4 w-4" aria-hidden="true" />
                {revealed.phone}
              </a>
              {revealed.whatsapp && (
                <a
                  href={revealed.whatsapp}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-gray-200 px-4 text-sm font-semibold text-gray-900"
                >
                  <MessageCircle className="h-4 w-4" aria-hidden="true" />
                  WhatsApp
                </a>
              )}
              <p className="text-xs text-gray-500">
                Say you found the home on Mitasafi.
              </p>
            </div>
          ) : landlord?.phone_mask ? (
            <div className="space-y-3">
              <div className="rounded-lg border border-dashed border-gray-300 bg-gray-50 px-4 py-3 text-center">
                <p className="text-[0.7rem] font-semibold uppercase tracking-[0.12em] text-gray-500">
                  Tap to reveal full number
                </p>
                <p className="mt-1 text-lg font-semibold tracking-wide text-gray-900">
                  {landlord.phone_mask}
                </p>
              </div>

              {asking ? (
                <form onSubmit={submit} className="space-y-2">
                  <div>
                    <label
                      htmlFor="reveal-name"
                      className="text-xs font-medium text-gray-600"
                    >
                      Your name
                    </label>
                    <input
                      id="reveal-name"
                      value={name}
                      onChange={(event) => setName(event.target.value)}
                      autoComplete="name"
                      className="mt-1 min-h-[44px] w-full rounded-lg border border-gray-300 px-3 text-base"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="reveal-phone"
                      className="text-xs font-medium text-gray-600"
                    >
                      Your phone
                    </label>
                    <input
                      id="reveal-phone"
                      value={phone}
                      onChange={(event) => setPhone(event.target.value)}
                      inputMode="tel"
                      autoComplete="tel"
                      placeholder="0712 345 678"
                      className="mt-1 min-h-[44px] w-full rounded-lg border border-gray-300 px-3 text-base"
                    />
                  </div>
                  {error && (
                    <p role="alert" className="text-xs text-red-600">
                      {error}
                    </p>
                  )}
                  <button
                    type="submit"
                    disabled={sending}
                    className="min-h-[44px] w-full rounded-lg bg-gray-900 px-4 text-sm font-semibold text-white disabled:opacity-60"
                  >
                    {sending ? "Checking..." : "Show contact"}
                  </button>
                </form>
              ) : (
                <button
                  type="button"
                  onClick={() => setAsking(true)}
                  className="min-h-[44px] w-full rounded-lg bg-gray-900 px-4 text-sm font-semibold text-white"
                >
                  Show contact
                </button>
              )}

              <p className="text-xs text-gray-500">
                No spam. We only use your details to help with this enquiry.
              </p>
            </div>
          ) : (
            <p className="text-sm text-gray-500">
              This landlord takes enquiries through Mitasafi. Use the contact
              button above.
            </p>
          )}
        </div>
      </section>

      <section className="rounded-xl border border-gray-200 bg-white p-4">
        <p className="text-[0.7rem] font-semibold uppercase tracking-[0.12em] text-gray-500">
          Common question
        </p>
        <h3 className="mt-1 text-sm font-semibold text-gray-900">
          How do I contact the landlord?
        </h3>
        <p className="mt-1 text-sm leading-relaxed text-gray-600">
          Tap Show contact and enter your name and phone number. You get the
          landlord&apos;s number and WhatsApp straight away, and they get your
          details so they can call you back.
        </p>
      </section>
    </div>
  );
}

// Helper to mask full name for privacy
function maskName(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "Property owner";
  if (parts.length === 1) return parts[0];

  const firstName = parts[0];
  const lastInitial = parts[parts.length - 1].charAt(0).toUpperCase();

  return `${firstName} ${lastInitial}.`;
}

export default ListingLandlord;
