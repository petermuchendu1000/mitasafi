import type { Metadata } from "next";
import { redirect } from "next/navigation";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { homeFont } from "@/components/landing/home-font";
import { getCachedUser } from "@/lib/cache/queries";
import { getProviderPayoutDispatchAccount } from "@/lib/payments/provider-payout-config";
import { getProviderEarnings } from "@/lib/services/payments";
import headerStyles from "../../jobs/[id]/job-detail.module.css";
import { PayoutForm } from "./PayoutForm";
import styles from "./payout.module.css";

export const metadata: Metadata = {
  title: "Request payout | MitaSafi Provider",
  robots: { index: false, follow: false },
};

const earnings = "/dashboard/provider/earnings";

export default async function PayoutRequestPage() {
  const { user } = await getCachedUser();
  if (!user)
    redirect("/login?redirectTo=%2Fdashboard%2Fprovider%2Fearnings%2Fpayout");

  const { summary } = await getProviderEarnings();
  return (
    <article
      className={`${homeFont.variable} ${headerStyles.page} ${styles.page}`}
      aria-labelledby="payout-title"
    >
      <header className={headerStyles.heading}>
        <Link className={headerStyles.back} href={earnings}>
          <ArrowLeft size={17} aria-hidden="true" /> Earnings
        </Link>
        <h1 id="payout-title">Request payout</h1>
        <p>Withdraw earnings to your M-Pesa number.</p>
      </header>

      <PayoutForm
        walletBalance={summary.walletBalance}
        pendingPayouts={summary.pendingPayouts}
        defaultPhone={user.phone || ""}
        showAutomaticTip={!!getProviderPayoutDispatchAccount()}
      />
    </article>
  );
}
