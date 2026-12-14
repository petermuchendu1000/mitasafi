import Link from "next/link";
import { Navbar, Footer } from "@/components/landing";
import { Container } from "@/components/ui";
import styles from "@/components/shared/reading-page.module.css";
import { LEGAL_LAST_UPDATED } from "@/lib/site/legal";

export function LegalPage({
  title,
  intro,
  showUpdated = true,
  children,
}: {
  title: string;
  intro: string;
  showUpdated?: boolean;
  children: React.ReactNode;
}) {
  return (
    <>
      <Navbar />
      <main className={styles.page} id="main-content" tabIndex={-1}>
        <Container size="narrow">
          <header className={styles.header}>
            <h1>{title}</h1>
            <p className={styles.intro}>{intro}</p>
            {showUpdated && (
              <p className={styles.updated}>
                Last updated {LEGAL_LAST_UPDATED}
              </p>
            )}
          </header>
          <article className={styles.body}>{children}</article>
        </Container>
      </main>
      <Footer />
    </>
  );
}

export function LegalSection({
  heading,
  id,
  children,
}: {
  heading: string;
  id?: string;
  children: React.ReactNode;
}) {
  return (
    <section id={id} className={styles.section + " " + styles.legalSection}>
      <h2>{heading}</h2>
      {children}
    </section>
  );
}

export function LegalLink({
  href,
  children,
}: {
  href: string;
  children: React.ReactNode;
}) {
  return (
    <Link href={href} className={styles.legalLink}>
      {children}
    </Link>
  );
}
