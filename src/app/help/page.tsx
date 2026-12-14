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
        className="divide-y divide-[var(--line)] border-y border-[var(--line)]"
        role="list"
        aria-label="Help topics"
      >
        {topics.map(({ title, description, href, icon: Icon }) => (
          <li key={href} className="min-w-0">
            <Link
              href={href}
              className="flex min-h-14 items-center gap-3 rounded-md px-2 py-3 text-left hover:bg-brand-50 focus-visible:outline-offset-[-2px] sm:px-3"
            >
              <Icon
                aria-hidden="true"
                className="size-5 shrink-0 text-brand-700"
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
                className="size-4 shrink-0 text-brand-700"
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
