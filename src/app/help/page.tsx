import type { Metadata } from "next";
import Link from "next/link";
import {
  ArrowRight,
  BookOpen,
  Building2,
  FileText,
  KeyRound,
  ShieldCheck,
} from "lucide-react";
import {
  HelpPage,
  HelpSection,
  helpLinkClass,
} from "@/components/help/HelpPage";

export const metadata: Metadata = {
  title: "Help Center | MitaSafi",
  description:
    "Get help signing in, staying safe, renting a home or publishing a listing on MitaSafi.",
  alternates: { canonical: "/help" },
};

const topics = [
  {
    title: "Sign-in help",
    description:
      "Find help with Google sign-in, SMS codes or a lost phone number.",
    href: "/help/sign-in",
    icon: KeyRound,
  },
  {
    title: "Stay safe",
    description:
      "Check who you’re dealing with and report a suspicious listing or payment request.",
    href: "/safety",
    icon: ShieldCheck,
  },
  {
    title: "Tenant rights",
    description:
      "Find where to turn with questions about rent, deposits or a dispute.",
    href: "/tenant-rights",
    icon: FileText,
  },
  {
    title: "Listing tips",
    description:
      "Prepare your property details and keep its availability up to date.",
    href: "/help/listing-tips",
    icon: Building2,
  },
  {
    title: "Tenant guide",
    description:
      "Plan a viewing, check your monthly costs and prepare to move in.",
    href: "/guides/tenants",
    icon: BookOpen,
  },
];

export default function HelpCenterPage() {
  return (
    <HelpPage
      title="How can we help?"
      intro="Find the next step for your MitaSafi account, rental or listing."
    >
      <ul
        className="grid gap-3 sm:grid-cols-2 sm:gap-4"
        aria-label="Help topics"
      >
        {topics.map(({ title, description, href, icon: Icon }) => (
          <li key={href} className="min-w-0">
            <Link
              href={href}
              className="group flex h-full items-start gap-3 rounded-xl border border-gray-200 p-4 text-left hover:border-brand-600 hover:bg-brand-50/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 sm:p-5"
            >
              <Icon
                aria-hidden="true"
                className="mt-0.5 size-5 shrink-0 text-brand-700"
              />
              <span className="min-w-0 flex-1">
                <span className="block font-semibold text-gray-950">
                  {title}
                </span>
                <span className="mt-1 block text-sm leading-relaxed text-gray-600">
                  {description}
                </span>
              </span>
              <ArrowRight
                aria-hidden="true"
                className="mt-1 size-4 shrink-0 text-brand-700"
              />
            </Link>
          </li>
        ))}
      </ul>
      <HelpSection title="Talk to MitaSafi">
        <p>
          Use the contact form to ask about a rental, service or account. Add
          the listing link or booking reference if you have it.
        </p>
        <Link href="/contact?type=support" className={helpLinkClass}>
          Contact support <ArrowRight aria-hidden="true" className="size-4" />
        </Link>
      </HelpSection>
    </HelpPage>
  );
}
