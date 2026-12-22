import Image from "next/image";
import Link from "next/link";
import type { PropertyType } from "@/lib/listings/types";
import { HomeIcon } from "./HomeIcons";
import { HomeSearch } from "./HomeSearch";
import styles from "./HomePage.module.css";

interface HomeHeroProps {
  areas: { label: string; value: string }[];
  types: { label: string; value: PropertyType }[];
  imageSrc: string;
}

export function HomeHero({ areas, types, imageSrc }: HomeHeroProps) {
  return (
    <section className={styles.hero} aria-labelledby="hero-heading">
      <div className={styles.wrap}>
        <div className={styles.heroGrid}>
          <div className={styles.heroCopy}>
            <p className={styles.heroEyebrow}>Rent, buy and move with MitaSafi</p>
            <h1 id="hero-heading">A clearer way to find a home in Kenya.</h1>
            <p className={styles.heroLead}>
              Use Find My Home for guided rent or buy searches, or explore
              rentals and local home services yourself.
            </p>

            <div className={styles.heroCtas}>
              <Link
                href="/find-my-home"
                className={styles.findMyHomeCta}
                aria-label="Find My Home"
              >
                <span className={styles.findMyHomeIcon}>
                  <HomeIcon name="home" size={25} />
                </span>
                <span className={styles.findMyHomeCopy}>
                  <strong>Find My Home</strong>
                  <span>Guided rent or buy search</span>
                </span>
                <HomeIcon name="arrow" size={21} />
              </Link>
              <Link
                href="/properties?residential=1"
                className={`${styles.outlineButton} ${styles.heroSecondaryCta}`}
              >
                Browse rentals
              </Link>
            </div>

            <p className={styles.searchPrompt}>Or search the marketplace yourself</p>
            <HomeSearch areas={areas} types={types} />
            <nav className={styles.heroLinks} aria-label="Browse marketplace">
              <Link href="/services/browse">
                Browse all home services <HomeIcon name="arrow" size={16} />
              </Link>
            </nav>
          </div>

          <figure className={styles.heroVisual}>
            <Image
              src={imageSrc}
              alt="Illustration of a sunlit apartment with a balcony and city view."
              fill
              preload
              sizes="(max-width: 859px) calc(100vw - 36px), (max-width: 1290px) 49vw, 625px"
            />
          </figure>
        </div>
      </div>
    </section>
  );
}
