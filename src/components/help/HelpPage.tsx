import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { Footer, Navbar } from "@/components/landing";
import { Container } from "@/components/ui";

export const helpLinkClass =
  "inline-flex min-h-11 items-center gap-2 rounded font-semibold text-brand-700 underline decoration-brand-700/30 underline-offset-4 hover:decoration-current focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand-700";

export function HelpPage({
  title,
  intro,
  children,
  back,
}: {
  title: string;
  intro: string;
  children: React.ReactNode;
  back?: { href: string; label: string };
}) {
  return (
    <>
      <Navbar />
      <main className="min-h-screen bg-white pt-24 pb-16 sm:pt-28 sm:pb-24 lg:pt-36">
        <Container size="narrow">
          <header className="border-b border-gray-200 pb-6 sm:pb-8">
            {back && (
              <Link
                href={back.href}
                className={`${helpLinkClass} mb-2 text-sm`}
              >
                <ArrowLeft aria-hidden="true" className="size-4" />
                {back.label}
              </Link>
            )}
            <h1 className="text-3xl font-bold tracking-tight text-gray-950 sm:text-5xl">
              {title}
            </h1>
            <p className="mt-3 max-w-2xl text-base leading-relaxed text-gray-600 sm:text-lg">
              {intro}
            </p>
          </header>
          <div className="mt-8 space-y-8 sm:mt-10 sm:space-y-10">
            {children}
          </div>
        </Container>
      </main>
      <Footer />
    </>
  );
}

export function HelpSection({
  title,
  id,
  children,
}: {
  title: string;
  id?: string;
  children: React.ReactNode;
}) {
  return (
    <section id={id} className="max-w-2xl scroll-mt-24 space-y-3 text-gray-700">
      <h2 className="text-xl font-semibold tracking-tight text-gray-950 sm:text-2xl">
        {title}
      </h2>
      <div className="space-y-3 leading-relaxed">{children}</div>
    </section>
  );
}
