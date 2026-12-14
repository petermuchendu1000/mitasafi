import { Suspense } from "react";
import Image from "next/image";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { ServiceSearchAutocomplete } from "@/components/services/ServiceSearchAutocomplete";
import styles from "@/app/services/services-landing.module.css";
import { SERVICES_IMAGES, SERVICES_BLUR_DATA } from "./images";

const categoryLinks = [
  { label: "Cleaning", slug: "cleaning" },
  { label: "Moving", slug: "moving-relocation" },
  { label: "Plumbing", slug: "plumbing" },
  { label: "Electrical", slug: "electrical" },
] as const;

export function ServicesHero() {
  return (
    <section className={styles.hero} aria-labelledby="services-hero-heading">
      <div className={styles.heroLayout}>
        <div className={styles.heroCopy}>
          <h1 id="services-hero-heading">Find home services in Kenya</h1>
          <p>
            Find a cleaner, mover or fundi near you. Compare services and
            request a quote when you’re ready.
          </p>
          <Suspense
            fallback={
              <p className={styles.searchLoading} role="status">
                Loading search…
              </p>
            }
          >
            <ServiceSearchAutocomplete
              variant="hero"
              placeholder="Search for a home service"
              showPopularOnFocus
              className={styles.search}
            />
          </Suspense>
          <nav className={styles.quickLinks} aria-label="Service shortcuts">
            {categoryLinks.map(({ label, slug }) => (
              <Link
                href={`/services/browse?category=${slug}`}
                key={slug}
                className="inline-flex min-h-[44px] items-center"
              >
                {label}
              </Link>
            ))}
          </nav>
          <Link href="/services/browse" className={styles.allServices}>
            Browse all services <ChevronRight size={17} aria-hidden="true" />
          </Link>
        </div>
        <div className={styles.heroPhoto}>
          <Image
            src={SERVICES_IMAGES.servicesHeroBg}
            alt="Plumber working under a kitchen sink"
            fill
            priority
            sizes="(max-width: 699px) 100vw, (max-width: 1250px) 44vw, 530px"
            placeholder="blur"
            blurDataURL={SERVICES_BLUR_DATA.servicesHeroBg}
          />
        </div>
      </div>
    </section>
  );
}
