import Link from "next/link";
import { ChevronDown } from "lucide-react";
import { SUPPORT_EMAIL } from "@/lib/site/urls";

const FAQS = [
  {
    question: "How do I check online rent collection?",
    answer:
      "Rent payments shows whether online collection is active. Payment details you save in Settings are for your records.",
    link: {
      label: "Check collection status",
      href: "/dashboard/landlord/reconcile#collection-status",
    },
  },
  {
    question: "Which requests can send me an email?",
    answer:
      "New rental applications and repair requests can send an email when the corresponding alert is enabled. You can still find the request in Applications or Maintenance if the email does not arrive.",
  },
  {
    question: "Will a saved rule add a late fee?",
    answer:
      "The lease’s grace period decides when rent shows as late. Saving a late fee rule keeps it for reference. The amount due excludes automatic late fees.",
  },
];

export function HelpSidebar({
  hideCollectionLink = false,
}: {
  hideCollectionLink?: boolean;
}) {
  return (
    <aside aria-labelledby="help-heading" className="xl:w-80 shrink-0">
      <div className="rounded-xl border border-gray-200 bg-white px-5 py-4">
        <h2 id="help-heading" className="text-sm font-semibold text-gray-900">
          Settings help
        </h2>
        <ul className="mt-2 divide-y divide-gray-100">
          {FAQS.map(({ question, answer, link }) => (
            <li key={question}>
              <details className="group">
                <summary className="flex min-h-[44px] cursor-pointer list-none items-center justify-between gap-3 py-2.5 text-sm text-gray-700 hover:text-brand-700 [&::-webkit-details-marker]:hidden">
                  {question}
                  <ChevronDown
                    aria-hidden="true"
                    className="size-4 shrink-0 text-gray-400 group-open:rotate-180"
                  />
                </summary>
                <p className="pb-3 text-sm leading-relaxed text-gray-600">
                  {answer}
                </p>
                {link && !hideCollectionLink && (
                  <Link
                    href={link.href}
                    className="inline-flex min-h-[44px] items-center text-sm font-medium text-brand-700 hover:underline"
                  >
                    {link.label}
                  </Link>
                )}
              </details>
            </li>
          ))}
        </ul>
        <div className="mt-1 flex flex-wrap gap-x-4 border-t border-gray-200">
          <Link
            href="/dashboard/landlord/help"
            className="inline-flex min-h-[44px] items-center text-sm font-medium text-brand-700 hover:underline"
          >
            Help center
          </Link>
          <a
            href={`mailto:${SUPPORT_EMAIL}`}
            className="inline-flex min-h-[44px] items-center text-sm font-medium text-brand-700 hover:underline"
          >
            Email support
          </a>
        </div>
      </div>
    </aside>
  );
}
