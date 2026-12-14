import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { Footer, Navbar } from "@/components/landing";
import { Container } from "@/components/ui";
import styles from "@/components/shared/reading-page.module.css";

export const helpLinkClass =
  "inline-flex min-h-11 items-center gap-2 rounded font-semibold text-brand-800 underline decoration-brand-700/40 underline-offset-4 hover:decoration-current";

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
      <main className={styles.page} id="main-content" tabIndex={-1}>
        <Container size="narrow">
          <header className={styles.header}>
            {back && (
              <Link
                href={back.href}
                className={helpLinkClass + " " + styles.back + " text-sm"}
              >
                <ArrowLeft aria-hidden="true" className="size-4 shrink-0" />
                {back.label}
              </Link>
            )}
            <h1>{title}</h1>
            <p className={styles.intro}>{intro}</p>
          </header>
          <div className={styles.body}>{children}</div>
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
    <section id={id} className={styles.section}>
      <h2>{title}</h2>
      <div className="space-y-3">{children}</div>
    </section>
  );
}
