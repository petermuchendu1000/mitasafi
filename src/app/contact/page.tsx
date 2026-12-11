import type { Metadata } from "next";
import Link from "next/link";
import { ArrowUpRight, Mail } from "lucide-react";
import { Footer, Navbar } from "@/components/landing";
import { Container } from "@/components/ui";
import { CONTACT_EMAIL } from "@/lib/site/urls";
import { ContactForm } from "./ContactForm";
import { parseContactTopic } from "./topics";

export const metadata: Metadata = {
  title: "Contact MitaSafi",
  description:
    "Contact MitaSafi for help with rentals, home services, property management or partnerships.",
  alternates: { canonical: "/contact" },
};

const contactLink =
  "-ml-1 inline-flex min-h-11 max-w-full items-center gap-2 rounded px-1 text-sm font-semibold text-brand-700 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700";

export default async function ContactPage({
  searchParams,
}: {
  searchParams: Promise<{ type?: string | string[] }>;
}) {
  const { type } = await searchParams;
  const topic = parseContactTopic(type);

  return (
    <>
      <Navbar />
      <main className="min-h-screen bg-white pb-16 pt-24 sm:pb-24 sm:pt-28 lg:pt-36">
        <Container size="default">
          <header className="max-w-2xl border-b border-gray-200 pb-6 sm:pb-8">
            <h1 className="text-3xl font-bold tracking-tight text-gray-950 sm:text-5xl">
              Contact MitaSafi
            </h1>
            <p className="mt-3 max-w-lg text-base leading-relaxed text-gray-600 sm:text-lg">
              Get help with a rental or service, or talk to us about working
              together.
            </p>
          </header>
          <div className="mt-7 grid items-start gap-8 sm:mt-10 lg:grid-cols-[minmax(0,1fr)_minmax(12rem,18rem)] lg:gap-12">
            <ContactForm key={topic} initialTopic={topic} />
            <aside
              aria-label="Other ways to get help"
              className="space-y-5 border-t border-gray-200 pt-5 lg:border-t-0 lg:pt-0"
            >
              <section aria-labelledby="contact-email-heading">
                <h2
                  id="contact-email-heading"
                  className="text-base font-semibold text-gray-950"
                >
                  Email us directly
                </h2>
                <a href={`mailto:${CONTACT_EMAIL}`} className={contactLink}>
                  <Mail aria-hidden="true" className="h-4 w-4 shrink-0" />
                  <span className="break-all">{CONTACT_EMAIL}</span>
                </a>
              </section>
              <section
                aria-labelledby="contact-faq-heading"
                className="border-t border-gray-200 pt-5"
              >
                <h2
                  id="contact-faq-heading"
                  className="text-base font-semibold text-gray-950"
                >
                  Quick answers
                </h2>
                <Link href="/#faq" className={contactLink}>
                  Frequently asked questions{" "}
                  <ArrowUpRight
                    aria-hidden="true"
                    className="h-4 w-4 shrink-0"
                  />
                </Link>
              </section>
            </aside>
          </div>
        </Container>
      </main>
      <Footer />
    </>
  );
}
