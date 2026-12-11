import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft, ReceiptText } from "lucide-react";
import { DepositRefundDispatchStatus } from "@/components/dashboard/DepositRefundDispatchStatus";
import { DepositRefundSmallBalance } from "@/components/dashboard/DepositRefundSmallBalance";
import {
  DepositRefundNotSent,
  DepositRefundReturned,
  DepositRefundTracking,
} from "@/components/dashboard/DepositRefundTracking";
import { homeFont } from "@/components/landing/home-font";
import { getCachedRoles, getCachedUser } from "@/lib/cache/queries";
import { hasRole } from "@/lib/identity/roles";
import {
  readDepositRefundDispatch,
  type DepositRefundDispatch,
} from "@/lib/landlord/lease-deposit-refund-dispatch";
import {
  readDepositRefundMonitoring,
  type DepositRefundMonitoringResult,
} from "@/lib/landlord/lease-deposit-refund-monitoring";
import {
  readDepositRefundPayment,
  type DepositRefundPayment,
} from "@/lib/landlord/lease-deposit-refund-payment";
import { readDepositRefundReadiness } from "@/lib/landlord/lease-deposit-refund-report";
import {
  depositRefundHref,
  depositRefundId,
  depositRefundOnlineMinimum,
  depositRefundReceiptPath,
  depositRefundReference,
  depositRefundStatusLabels,
  isSmallDepositRefund,
  landlordDepositRefundPath,
  type DepositRefundReadiness,
} from "@/lib/landlord/lease-deposit-refunds";
import { formatLeaseDepositAmount } from "@/lib/landlord/lease-deposits";
import {
  landlordMoveOutPath,
  moveOutHref,
} from "@/lib/landlord/lease-move-out";
import { getDepositRefundDispatchAccounts } from "@/lib/payments/deposit-refund-dispatch-config";
import controls from "../../../../rent/utilities/utilities.module.css";
import { AuthorizationForm, CancelAuthorization } from "./AuthorizationForm";
import { DispatchForm } from "./DispatchForm";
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

function RefundDetails({
  data,
  payment,
  tracking,
  dispatch,
  enabledForAccount,
  refreshHref,
}: {
  data: DepositRefundReadiness;
  payment?: DepositRefundPayment;
  tracking?: DepositRefundMonitoringResult;
  dispatch: DepositRefundDispatch | null;
  enabledForAccount: boolean;
  refreshHref: string;
}) {
  const amount = formatLeaseDepositAmount(data.amount, data.currency);
  const smallRefund = !payment && isSmallDepositRefund(data);
  const observation =
    tracking?.state === "ready" ? tracking.data.provider_observation : null;
  const payoutBeingChecked =
    observation === "pending" ||
    observation === "review" ||
    observation === "reconciled" ||
    (data.status === "authorized" &&
      data.authorization_id !== null &&
      !data.can_cancel);
  const showDispatchForm =
    enabledForAccount &&
    data.status === "authorized" &&
    !dispatch?.state &&
    !payoutBeingChecked;
  return (
    <section className={controls.card} aria-labelledby="refund-unit">
      <div className={controls.cardHeader}>
        <div>
          <h2 id="refund-unit">{data.unit_label}</h2>
          <p className={controls.muted}>
            {payment?.status === "review"
              ? "Refund needs review"
              : payment?.status === "confirmed"
                ? "Refund sent"
                : smallRefund
                  ? "Below the M-Pesa minimum"
                  : depositRefundStatusLabels[data.status]}
          </p>
        </div>
        <div className={controls.figure}>
          <p className={controls.muted}>Agreed refund</p>
          <p className={styles.figure}>{amount}</p>
        </div>
      </div>
      {payment ? (
        <>
          <dl className={styles.fields}>
            <div>
              <dt>Refund reference</dt>
              <dd className={styles.reference}>{payment.reference}</dd>
            </div>
            {payment.paid_on && (
              <div>
                <dt>
                  {payment.status === "review"
                    ? "Originally recorded"
                    : "Sent on"}
                </dt>
                <dd>
                  <time dateTime={payment.paid_on}>
                    {day.format(new Date(`${payment.paid_on}T12:00:00Z`))}
                  </time>
                </dd>
              </div>
            )}
          </dl>
          {payment.status === "review" && (
            <p className={controls.muted}>
              A payment update needs review. Check this record before taking
              further action.
            </p>
          )}
          {payment.receipt && (
            <a
              className={controls.link}
              href={depositRefundReceiptPath(data.statement_id)}
            >
              <ReceiptText size={16} aria-hidden="true" />{" "}
              {payment.status === "review"
                ? "View original refund receipt"
                : "View refund receipt"}
            </a>
          )}
        </>
      ) : data.status === "no_refund" ? (
        <p>No refund is due on this statement.</p>
      ) : smallRefund ? (
        <DepositRefundSmallBalance
          side="landlord"
          statementId={data.statement_id}
        />
      ) : data.status === "unsupported" ? (
        <p>
          Online refund setup supports agreed KES refunds of KES{" "}
          {depositRefundOnlineMinimum} or more.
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
            {data.status === "authorized" && data.authorization_id && (
              <div>
                <dt>Refund reference</dt>
                <dd className={styles.reference}>
                  {depositRefundReference(data.authorization_id)}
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
          {data.status === "authorized" &&
            !enabledForAccount &&
            !dispatch?.state && (
              <p className={controls.muted}>
                Use this reference to match the payout to this statement.
              </p>
            )}
          {data.closed_non_send ? (
            <DepositRefundNotSent
              reason={data.closed_non_send}
              owner
              detail={
                data.can_authorize
                  ? "Review a new authorization to create a separate refund reference."
                  : undefined
              }
            />
          ) : (
            data.returned_at && (
              <DepositRefundReturned
                at={data.returned_at}
                detail={
                  data.can_authorize
                    ? "Approve another attempt to create a new refund reference."
                    : undefined
                }
              />
            )
          )}
          {dispatch?.state && (
            <DepositRefundDispatchStatus
              dispatch={dispatch}
              owner
              refreshHref={refreshHref}
            />
          )}
          {tracking &&
            (!dispatch?.state ||
              (dispatch.state === "submitted" &&
                observation &&
                observation !== "not_found")) && (
              <DepositRefundTracking
                tracking={tracking}
                refreshHref={refreshHref}
                owner
              />
            )}
          {payoutBeingChecked && !dispatch?.state && (
            <p className={controls.muted}>
              A payout is being checked. You can’t cancel the authorization
              during this check.
            </p>
          )}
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
              isNewAttempt={Boolean(data.returned_at || data.closed_non_send)}
            />
          )}
          {showDispatchForm &&
            data.authorization_id &&
            data.authorization_token && (
              <DispatchForm
                statement={data.statement_id}
                authorization={data.authorization_id}
                token={data.authorization_token}
                amount={amount}
              />
            )}
          {data.can_cancel && data.authorization_id && !payoutBeingChecked && (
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
}: {
  searchParams: Promise<{ statement?: string | string[] }>;
}) {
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
  const scope = statement.success
    ? {
        actor: session.user.id,
        side: "landlord" as const,
        statementId: statement.data,
      }
    : null;
  const [result, evidence] = scope
    ? await Promise.all([
        readDepositRefundReadiness(scope),
        readDepositRefundPayment(scope),
      ])
    : [{ state: "statement" as const }, { state: "missing" as const }];
  const payment = evidence.state === "ready" ? evidence.data : undefined;
  const reliable =
    result.state === "ready" &&
    evidence.state !== "unavailable" &&
    (payment
      ? payment.amount === result.data.amount &&
        payment.currency === result.data.currency &&
        payment.lease_id === result.data.lease_id
      : result.data.status !== "paid");
  const [tracking, dispatch] =
    scope &&
    reliable &&
    result.data.status === "authorized" &&
    result.data.authorization_id &&
    evidence.state === "missing"
      ? await Promise.all([
          readDepositRefundMonitoring(scope),
          readDepositRefundDispatch(scope),
        ])
      : [undefined, null];
  const enabledForAccount = Boolean(
    dispatch?.merchant_id &&
    getDepositRefundDispatchAccounts().some(
      (entry) => entry.merchantId === dispatch.merchant_id,
    ),
  );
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
        <h1>{payment ? "Deposit refund" : "Deposit refund setup"}</h1>
      </header>
      {result.state === "ready" && reliable ? (
        <RefundDetails
          data={result.data}
          payment={payment}
          tracking={tracking}
          dispatch={dispatch}
          enabledForAccount={enabledForAccount}
          refreshHref={self}
        />
      ) : (
        <section className={controls.card} aria-label="Refund unavailable">
          <p>
            {result.state === "statement"
              ? "Open an agreed statement to prepare its deposit refund."
              : "Couldn’t load the refund setup."}
          </p>
          {result.state !== "statement" && (
            <a className={controls.link} href={self}>
              Try again
            </a>
          )}
        </section>
      )}
    </article>
  );
}
