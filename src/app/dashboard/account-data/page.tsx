import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft, ShieldCheck } from "lucide-react";
import { homeFont } from "@/components/landing/home-font";
import { Logo } from "@/components/ui/Logo";
import { LEGAL_CONTACT_EMAIL } from "@/lib/site/legal";
import { isAccountDataExportEnabled } from "@/lib/feature-flags/account-data-export";
import {
  accountDataBack,
  accountDataHref,
  accountDataSource,
  localExportDate,
} from "@/lib/account-data/options";
import {
  getAccountDataOwner,
  getAvailableAccountDataSections,
} from "@/lib/account-data/service";
import { ExportForm } from "./ExportForm";
import styles from "./account-data.module.css";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Account data | MitaSafi",
  robots: { index: false, follow: false },
};

export default async function AccountDataPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string | string[] }>;
}) {
  if (!(await isAccountDataExportEnabled())) notFound();

  const { from } = await searchParams;
  const href = accountDataHref(accountDataSource(from));
  const userId = await getAccountDataOwner();
  const signIn = `/login?redirectTo=${encodeURIComponent(href)}`;
  if (!userId) redirect(signIn);

  const sections = await getAvailableAccountDataSections(userId);
  const today = localExportDate(new Date());

  return (
    <div className={`${homeFont.className} ${styles.shell}`}>
      <header className={styles.topbar}>
        <div>
          <Link href={accountDataBack(from)} className={styles.link}>
            <ArrowLeft size={17} aria-hidden="true" /> Settings
          </Link>
          <Logo variant="full" size="xs" />
        </div>
      </header>
      <main className={styles.main}>
        <header className={styles.heading}>
          <h1>Account data</h1>
          <p>
            Download a copy of the information linked to your MitaSafi account.
          </p>
        </header>

        {sections ? (
          <ExportForm available={sections} today={today} signIn={signIn} />
        ) : (
          <section className={styles.card} aria-labelledby="unavailable-title">
            <h2 id="unavailable-title">Download unavailable</h2>
            <p>Try again in a moment or contact us for help with your data.</p>
            <a className={styles.link} href={href}>
              Try again
            </a>
          </section>
        )}

        <aside className={styles.privacy} aria-labelledby="privacy-title">
          <ShieldCheck size={20} aria-hidden="true" />
          <div>
            <h2 id="privacy-title">Keep your copy private</h2>
            <p>
              Your download can include your contact details and financial
              activity. Shared messages, files, and other people’s personal
              details are excluded.
            </p>
            <a className={styles.link} href={`mailto:${LEGAL_CONTACT_EMAIL}`}>
              Ask about other records
            </a>
          </div>
        </aside>
      </main>
    </div>
  );
}
