import type { Metadata } from "next";
import Link from "next/link";
import { Plus } from "lucide-react";
import { homeFont } from "@/components/landing/home-font";
import { getCachedUser, getProviderWithProfile } from "@/lib/cache/queries";
import headerStyles from "../jobs/[id]/job-detail.module.css";
import { getProviderServices } from "./actions";
import { ServicesGrid } from "./ServicesGrid";
import styles from "./services.module.css";

export const metadata: Metadata = {
  title: "My services | MitaSafi Provider",
  robots: { index: false, follow: false },
};

export default async function MyServicesPage() {
  const { user } = await getCachedUser();
  const [{ services, error }, { data }] = await Promise.all([
    getProviderServices(),
    user ? getProviderWithProfile(user.id) : Promise.resolve({ data: null }),
  ]);
  const isProfileVisible =
    data?.provider.is_active === true &&
    data.provider.account_status === "active";
  const needsProfile =
    error === "Provider profile not found" || error === "Provider not found";

  return (
    <article
      className={`${homeFont.variable} ${headerStyles.page}`}
      aria-labelledby="my-services"
    >
      <header className={`${headerStyles.heading} ${styles.heading}`}>
        <div>
          <h1 id="my-services" tabIndex={-1}>
            My services
          </h1>
          <p>Manage what you offer and how clients see it.</p>
        </div>
        {!error && (
          <Link
            className={`${styles.action} ${styles.add} action-primary`}
            href="/dashboard/provider/services/new"
          >
            <Plus size={19} aria-hidden="true" /> Add services
          </Link>
        )}
      </header>

      {error ? (
        <section className={styles.empty} aria-labelledby="services-error">
          <h2 id="services-error">
            {needsProfile
              ? "Set up your provider profile"
              : "Couldn’t load your services"}
          </h2>
          {needsProfile ? (
            <Link className={styles.action} href="/dashboard/provider/profile">
              Set up profile
            </Link>
          ) : (
            <form action="/dashboard/provider/services" method="get">
              <button type="submit" className={styles.action}>
                Reload services
              </button>
            </form>
          )}
        </section>
      ) : (
        <ServicesGrid services={services} isProfileVisible={isProfileVisible} />
      )}
    </article>
  );
}
