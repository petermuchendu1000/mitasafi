import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { redirect } from "next/navigation";
import { CustomerDashboardShell } from "@/components/dashboard/services";
import { homeFont } from "@/components/landing/home-font";
import { formatLeaseDepositAmount } from "@/lib/landlord/lease-deposits";
import { readDepositRefundReadiness } from "@/lib/landlord/lease-deposit-refund-report";
import {
  depositRefundHref,
  depositRefundId,
  depositRefundStatusLabels,
  tenantDepositRefundPath,
  type DepositRefundReadiness,
} from "@/lib/landlord/lease-deposit-refunds";
import { moveOutHref, tenantMoveOutPath } from "@/lib/landlord/lease-move-out";
import { getCustomerUnreadMessageCount } from "@/lib/services/dashboard";
import { createClient } from "@/lib/supabase/server";
import { formatRentDate } from "../../rent-display";
import controls from "../../utilities/utilities.module.css";
import { ConfirmRecipient } from "./ConfirmRecipient";
import styles from "./refunds.module.css";

export const metadata: Metadata = {
  title: "Deposit refund | MitaSafi",
  robots: { index: false },
};
export const dynamic = "force-dynamic";

const recipientCopy = {
  unverified: "There’s no verified Kenyan mobile number on this account.",
  not_confirmed: "This is the verified mobile number on your account.",
  confirmed: "You confirmed this number for this refund.",
  changed: "Your verified number changed after your earlier confirmation.",
} satisfies Record<DepositRefundReadiness["recipient"], string>;

function RefundDetails({
  refund,
  href,
}: {
  refund: DepositRefundReadiness;
  href: string;
}) {
  const {
    amount,
    currency,
    status,
    recipient,
    masked_phone: maskedPhone,
    recipient_token: token,
    authorization_id: authorization,
    authorized_at: authorizedAt,
  } = refund;
  const canConfirm = refund.can_confirm && token && maskedPhone;
  const showRecipient = status !== "unsupported" && status !== "no_refund";
  return (
    <>
      <section
        className={`${controls.card} ${styles.summary}`}
        aria-labelledby="refund-summary-heading"
      >
        <div className={styles.top}>
          <div>
            <h2 id="refund-summary-heading">{refund.unit_label}</h2>
            <p className={styles.status}>{depositRefundStatusLabels[status]}</p>
          </div>
          <div className={styles.money}>
            <span className={controls.muted}>Agreed refund</span>
            <strong>{formatLeaseDepositAmount(amount, currency)}</strong>
          </div>
        </div>
        {status === "authorized" && (
          <p className={controls.muted}>
            Your landlord authorized this refund
            {authorizedAt && (
              <>
                {" "}
                on{" "}
                <time dateTime={authorizedAt}>
                  {formatRentDate(authorizedAt)}
                </time>
              </>
            )}
            . There’s no refund payment recorded here yet.
          </p>
        )}
        {status === "ready" && (
          <p className={controls.muted}>
            Your landlord can review and authorize the refund.
          </p>
        )}
        {status === "waiting_for_setup" && refund.source !== "verified" && (
          <p className={controls.muted}>
            Your landlord still needs to set up the refund.
          </p>
        )}
        {status === "review" && (
          <p className={controls.muted}>
            Your landlord needs to review the refund details before it can go
            ahead.
          </p>
        )}
        {status === "unsupported" && (
          <p className={controls.muted}>
            Contact your landlord to arrange this refund.
          </p>
        )}
      </section>
      {showRecipient && (
        <section
          className={`${controls.card} ${styles.recipient}`}
          aria-labelledby="refund-number-heading"
        >
          <h2 id="refund-number-heading">M-Pesa number</h2>
          {maskedPhone && (
            <strong className={styles.mask}>{maskedPhone}</strong>
          )}
          <p className={controls.muted}>{recipientCopy[recipient]}</p>
          {canConfirm && (
            <ConfirmRecipient
              key={token}
              statementId={refund.statement_id}
              token={token}
              refreshHref={href}
            />
          )}
          {recipient === "changed" && !canConfirm && authorization && (
            <p className={controls.muted}>
              Your landlord must cancel the earlier authorization before you can
              confirm a different number.
            </p>
          )}
          {(recipient === "unverified" ||
            (recipient === "changed" && !maskedPhone)) && (
            <Link href="/contact" className={controls.link}>
              Get help with your account
            </Link>
          )}
        </section>
      )}
    </>
  );
}

export default async function TenantDepositRefund({
  searchParams,
}: {
  searchParams?: Promise<{ statement?: string | string[] }>;
} = {}) {
  const query = await searchParams;
  const parsed = depositRefundId.safeParse(query?.statement);
  const statement = parsed.success ? parsed.data : undefined;
  const href = statement
    ? depositRefundHref(tenantDepositRefundPath, statement)
    : tenantDepositRefundPath;
  const client = await createClient();
  const {
    data: { user },
    error,
  } = await client.auth.getUser();
  if (!user || error) redirect(`/login?redirectTo=${encodeURIComponent(href)}`);

  const [{ data: profile }, unreadMessageCount, result] = await Promise.all([
    client
      .from("profiles")
      .select("full_name,email,avatar_url")
      .eq("id", user.id)
      .maybeSingle(),
    getCustomerUnreadMessageCount(user.id),
    statement
      ? readDepositRefundReadiness({
          actor: user.id,
          side: "tenant",
          statementId: statement,
        })
      : { state: "statement" as const },
  ]);
  const refund = result.state === "ready" ? result.data : null;
  return (
    <CustomerDashboardShell
      profile={{
        userId: user.id,
        name: profile?.full_name || user.email?.split("@")[0] || "You",
        email: profile?.email || user.email || "",
        avatarUrl: profile?.avatar_url ?? null,
        unreadMessageCount,
      }}
    >
      <article className={`${homeFont.variable} ${controls.page}`}>
        <header className={controls.heading}>
          <Link
            href={moveOutHref(tenantMoveOutPath, refund?.lease_id)}
            className={controls.link}
          >
            <ArrowLeft size={16} aria-hidden="true" /> Move-out statement
          </Link>
          <h1>Deposit refund</h1>
        </header>
        {refund ? (
          <RefundDetails refund={refund} href={href} />
        ) : (
          <section
            className={controls.card}
            aria-label="Deposit refund unavailable"
          >
            <p>
              {result.state === "statement"
                ? "Open your agreed move-out statement to check the refund."
                : "Couldn’t load the refund details."}
            </p>
            {result.state === "unavailable" && (
              <a href={href} className={controls.link}>
                Try again
              </a>
            )}
          </section>
        )}
      </article>
    </CustomerDashboardShell>
  );
}
