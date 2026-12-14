import Image from "next/image";
import Link from "next/link";
import { ArrowRight, ChevronDown } from "lucide-react";
import { Footer, Navbar } from "@/components/landing";
import { Container } from "@/components/ui/Container";
import { buttonVariants } from "@/components/ui/Button";
import styles from "./marketplace-partner.module.css";

interface PartnerPageProps {
  path: string;
  audience: string;
  title: string;
  description: string;
  image: { src: string; alt: string };
  primary: { label: string; href: string };
  secondary: { label: string; href: string };
  workflow: { title: string; description: string }[];
  questions: { title: string; answer: string }[];
  support: { label: string; href: string };
}

export function MarketplacePartnerPage({
  path,
  audience,
  title,
  description,
  image,
  primary,
  secondary,
  workflow,
  questions,
  support,
}: PartnerPageProps) {
  return (
    <>
      <Navbar />
      <main className={styles.page} id="main-content" tabIndex={-1}>
        <Container>
          <header className={styles.hero}>
            <div className={styles.intro}>
              <nav aria-label="Breadcrumb" className={styles.breadcrumb}>
                <Link href="/">Home</Link>
                <span aria-hidden="true">/</span>
                <span aria-current="page">{audience}</span>
              </nav>
              <h1>{title}</h1>
              <p>{description}</p>
              <div className={styles.actions}>
                <Link href={primary.href} className={buttonVariants()}>
                  {primary.label} <ArrowRight size={17} aria-hidden="true" />
                </Link>
                <Link
                  href={secondary.href}
                  className={buttonVariants({ variant: "secondary" })}
                >
                  {secondary.label}
                </Link>
              </div>
            </div>
            <div className={styles.media}>
              <Image
                src={image.src}
                alt={image.alt}
                fill
                preload
                sizes="(min-width: 1000px) 50vw, 100vw"
              />
            </div>
          </header>

          <section
            id="how-it-works"
            className={styles.workflow}
            aria-labelledby="partner-steps"
          >
            <h2 id="partner-steps">How it works</h2>
            <ol className={styles.steps}>
              {workflow.map((step) => (
                <li key={step.title}>
                  <h3>{step.title}</h3>
                  <p>{step.description}</p>
                </li>
              ))}
            </ol>
          </section>

          <section
            className={styles.questions}
            aria-labelledby="partner-questions"
          >
            <h2 id="partner-questions">Common questions</h2>
            <div>
              {questions.map((question) => (
                <details key={question.title}>
                  <summary>
                    {question.title}
                    <ChevronDown size={18} aria-hidden="true" />
                  </summary>
                  <p>{question.answer}</p>
                </details>
              ))}
            </div>
          </section>

          <section className={styles.footer} aria-labelledby="partner-support">
            <h2 id="partner-support">Need help getting started?</h2>
            <Link
              href={support.href}
              className={buttonVariants({ variant: "secondary" })}
            >
              {support.label}
            </Link>
            <script
              type="application/ld+json"
              dangerouslySetInnerHTML={{
                __html: JSON.stringify({
                  "@context": "https://schema.org",
                  "@type": "WebPage",
                  name: title,
                  url: path,
                  description,
                }).replaceAll("<", "\\u003c"),
              }}
            />
          </section>
        </Container>
      </main>
      <Footer />
    </>
  );
}
