import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { homeFont } from "@/components/landing/home-font";
import { getCachedRoles, getCachedUser } from "@/lib/cache/queries";
import { hasRole } from "@/lib/identity/roles";
import { readDepositRefundReadiness } from "@/lib/landlord/lease-deposit-refund-report";
import {
  depositRefundHref,
  depositRefundId,
  depositRefundStatusLabels,
  landlordDepositRefundPath,
  type DepositRefundReadiness,
} from "@/lib/landlord/lease-deposit-refunds";
import { formatLeaseDepositAmount } from "@/lib/landlord/lease-deposits";
import {
  landlordMoveOutPath,
  moveOutHref,
} from "@/lib/landlord/lease-move-out";
import controls from "../../../../rent/utilities/utilities.module.css";
import { AuthorizationForm, CancelAuthorization } from "./AuthorizationForm";
import styles from "./refunds.module.css";

export const metadata: Metadata = {
  title: "Deposit refund setup | MitaSafi",
  robots: { index: false },
};
export const dynamic = "force-dynamic";

const sourceLabel = {
  missing: "Verification needed",
  verified: "Verified for this landlord",
  suspended: "Suspended",
} satisfies Record<DepositRefundReadiness["source"], string>;

const recipientLabel = {
  unverified: "Awaiting a verified phone",
  not_confirmed: "Awaiting tenant confirmation",
  confirmed: "Confirmed by tenant",
  changed: "Tenant must confirm again",
} satisfies Record<DepositRefundReadiness["recipient"], string>;

const day = new Intl.DateTimeFormat("en-KE", {
  dateStyle: "medium",
  timeZone: "Africa/Nairobi",
});

function RefundDetails({ data }: { data: DepositRefundReadiness }) {
  const amount = formatLeaseDepositAmount(data.amount, data.currency);
  return (
    <section className={controls.card} aria-labelledby="refund-unit">
      <div className={controls.cardHeader}>
        <div>
          <h2 id="refund-unit">{data.unit_label}</h2>
          <p className={controls.muted}>
            {depositRefundStatusLabels[data.status]}
          </p>
        </div>
        <div className={controls.figure}>
          <p className={controls.muted}>Agreed refund</p>
          <p className={styles.figure}>{amount}</p>
        </div>
      </div>
      {data.status === "no_refund" ? (
        <p>No refund is due on this statement.</p>
      ) : data.status === "unsupported" ? (
        <p>
          Online refund setup supports agreed KES refunds of KES 10 or more.
        </p>
      ) : (
        <>
          <dl className={styles.fields}>
            <div>
              <dt>Funding account</dt>
              <dd>{sourceLabel[data.source]}</dd>
            </div>
            <div>
              <dt>Tenant’s M-Pesa destination</dt>
              <dd>{data.masked_phone ?? recipientLabel[data.recipient]}</dd>
            </div>
            {data.masked_phone && (
              <div>
                <dt>Destination status</dt>
                <dd>{recipientLabel[data.recipient]}</dd>
              </div>
            )}
            {data.authorized_at && (
              <div>
                <dt>Authorization saved</dt>
                <dd>
                  <time dateTime={data.authorized_at}>
                    {day.format(new Date(data.authorized_at))}
                  </time>
                </dd>
              </div>
            )}
          </dl>
          {data.status === "review" && (
            <p className={controls.muted}>
              The lease, deposit or payout setup changed. Review the current
              details before authorizing again.
            </p>
          )}
          <p className={controls.muted}>
            Authorization records your approval. No refund payment is recorded
            here.
          </p>
          {data.source !== "verified" && (
            <Link className={controls.link} href="/dashboard/landlord/help">
              Get help with the funding account
            </Link>
          )}
          {data.can_authorize && data.authorization_token && (
            <AuthorizationForm
              key={data.authorization_token}
              statement={data.statement_id}
              token={data.authorization_token}
              amount={amount}
            />
          )}
          {data.can_cancel && data.authorization_id && (
            <CancelAuthorization
              key={data.authorization_id}
              authorization={data.authorization_id}
            />
          )}
        </>
      )}
    </section>
  );
}

export default async function LandlordDepositRefund({
  searchParams,
}: { searchParams?: Promise<{ statement?: string | string[] }> } = {}) {
  const [session, roles, query] = await Promise.all([
    getCachedUser(),
    getCachedRoles(),
    searchParams,
  ]);
  const statement = depositRefundId.safeParse(query?.statement);
  const self = statement.success
    ? depositRefundHref(landlordDepositRefundPath, statement.data)
    : landlordDepositRefundPath;
  if (session.error || !session.user)
    redirect(`/login?redirectTo=${encodeURIComponent(self)}`);
  if (roles.error || !hasRole(roles.roles, "landlord")) redirect("/dashboard");
  const result = statement.success
    ? await readDepositRefundReadiness({
        actor: session.user.id,
        side: "landlord",
        statementId: statement.data,
      })
    : { state: "statement" as const };
  const back =
    result.state === "ready"
      ? moveOutHref(landlordMoveOutPath, result.data.lease_id)
      : landlordMoveOutPath;
  return (
    <article className={`${homeFont.variable} ${controls.page}`}>
      <header className={controls.heading}>
        <Link href={back} className={controls.link}>
          <ArrowLeft size={16} aria-hidden="true" /> Move-out statements
        </Link>
        <h1>Deposit refund setup</h1>
      </header>
      {result.state === "ready" ? (
        <RefundDetails data={result.data} />
      ) : (
        <section className={controls.card} aria-label="Refund unavailable">
          <p>
            {result.state === "statement"
              ? "Open an agreed statement to prepare its deposit refund."
              : "Couldn’t load the refund setup."}
          </p>
          {result.state === "unavailable" && (
            <a className={controls.link} href={self}>
              Try again
            </a>
          )}
        </section>
      )}
    </article>
  );
}
