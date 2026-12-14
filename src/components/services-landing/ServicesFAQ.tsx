import { ChevronDown } from "lucide-react";
import { Container } from "@/components/ui/Container";
import { Section, SectionHeader } from "@/components/ui/Section";

type Question = { question: string; answer: string; anchor?: string };

const questions: Question[] = [
  {
    anchor: "pricing",
    question: "How much do services cost?",
    answer:
      "Each provider sets their prices. Check the service page for the listed price or use the quote option to describe the job and ask for an estimate.",
  },
  {
    question: "How do I find a service provider?",
    answer:
      "Search by service or choose a category. You can filter by location, budget and rating, then open provider profiles to check their services and reviews.",
  },
  {
    question: "Where can I see provider verification?",
    answer:
      "Check the verification badge on the provider’s profile. You can also choose the ID verified filter when browsing.",
  },
  {
    question: "How do I request a service?",
    answer:
      "Open the provider’s service page and choose the request or quote option. Sign in and add your location and the details of the job.",
  },
  {
    question: "Where can I get help with a booking?",
    answer:
      "Open the booking from your dashboard to see its status, contact the provider, or view the support options available for that booking.",
  },
  {
    question: "How do I find someone who covers my area?",
    answer:
      "Choose your town or add specific areas in the filters. Check the provider’s listed coverage and ask about availability when you submit a request.",
  },
];

const faqJsonLd = {
  "@context": "https://schema.org",
  "@type": "FAQPage",
  mainEntity: questions.map(({ question, answer }) => ({
    "@type": "Question",
    name: question,
    acceptedAnswer: { "@type": "Answer", text: answer },
  })),
};

export function ServicesFAQ() {
  return (
    <Section background="white" padding="md" id="faq">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(faqJsonLd) }}
      />
      <Container size="default">
        <SectionHeader title="Booking and pricing questions" align="left" />
        <div className="mt-6 max-w-3xl border-t border-[var(--line)]">
          {questions.map(({ question, answer, anchor }) => (
            <details
              key={question}
              id={anchor}
              open={anchor === "pricing"}
              className="group scroll-mt-24 border-b border-[var(--line)]"
            >
              <summary className="flex min-h-[48px] cursor-pointer list-none items-center justify-between gap-3 py-2.5 text-left font-semibold text-[var(--ink)] [&::-webkit-details-marker]:hidden">
                {question}
                <ChevronDown
                  size={17}
                  className="shrink-0 text-[var(--brand-link)] group-open:rotate-180"
                  aria-hidden="true"
                />
              </summary>
              <p className="max-w-prose pb-4 text-[var(--muted)]">{answer}</p>
            </details>
          ))}
        </div>
      </Container>
    </Section>
  );
}
