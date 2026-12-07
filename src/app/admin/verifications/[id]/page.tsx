import { ArrowLeft, ArrowRight } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  getVerificationDetail,
  type VerificationDocument,
} from "@/lib/services/admin-verification";
import { auditHref } from "../../audit/audit-view";
import { queueHref, readQueueView, type QueueParams } from "../queue-view";
import { DocumentViewer } from "./DocumentViewer";
import { VerificationActions } from "./VerificationActions";
import { reviewDate } from "./review-format";
import styles from "./verification-detail.module.css";

const statusLabels: Record<string, string> = {
  pending: "Needs review",
  rejected: "Corrections requested",
  approved: "Approved",
};

const providerTypes: Record<string, string> = {
  individual: "Individual",
  company: "Registered business",
};

function DocumentList({ documents }: { documents: VerificationDocument[] }) {
  return (
    <ul className={styles.documents} role="list">
      {documents.map((document) => (
        <li key={document.id}>
          <DocumentViewer document={document} />
        </li>
      ))}
    </ul>
  );
}

export default async function VerificationDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<QueueParams>;
}) {
  const [{ id: providerId }, queue] = await Promise.all([params, searchParams]);
  const { filter, page } = readQueueView(queue);
  const caseHref = queueHref(filter, page, providerId);
  const result = await getVerificationDetail(providerId);

  if (result.error === "not-found") notFound();

  const back = (
    <Link href={queueHref(filter, page)} className={styles.back}>
      <ArrowLeft size={17} aria-hidden="true" /> Back to verifications
    </Link>
  );

  if (result.error) {
    return (
      <div className={styles.page}>
        {back}
        <div className={styles.notice}>
          <h1>Couldn’t load verification</h1>
          <a className={styles.back} href={caseHref}>
            Try again
          </a>
        </div>
      </div>
    );
  }

  const { data: detail } = result;
  const { reviewStatus, reviewUpdatedAt, submittedAt } = detail;
  const matching = detail.documents.filter(
    ({ status }) => status === reviewStatus,
  );
  const latestCorrections =
    reviewStatus === "rejected"
      ? matching.filter(({ reviewedAt }) => reviewedAt === reviewUpdatedAt)
      : [];
  const currentDocuments = latestCorrections.length
    ? latestCorrections
    : matching;
  const currentIds = new Set(currentDocuments.map(({ id }) => id));
  const earlierDocuments = detail.documents.filter(
    ({ id }) => !currentIds.has(id),
  );
  const needsDecision = reviewStatus === "pending";
  const providerType = providerTypes[detail.businessType ?? ""];

  return (
    <article className={styles.page} aria-labelledby="verification-title">
      {back}
      <header className={styles.header}>
        <div className={styles.title}>
          <h1 id="verification-title">{detail.providerName}</h1>
          {reviewStatus && (
            <span className={styles.status} data-status={reviewStatus}>
              {statusLabels[reviewStatus] ?? "Status unavailable"}
            </span>
          )}
        </div>
        {(providerType || submittedAt) && (
          <div className={styles.metadata}>
            {providerType && <span>{providerType}</span>}
            {submittedAt && (
              <span>
                Submitted{" "}
                <time dateTime={submittedAt}>{reviewDate(submittedAt)}</time>
              </span>
            )}
          </div>
        )}
      </header>

      <div className={styles.layout}>
        <section
          className={styles.evidence}
          aria-labelledby="submitted-documents"
        >
          <h2 id="submitted-documents">Submitted documents</h2>
          {currentDocuments.length > 0 ? (
            <DocumentList documents={currentDocuments} />
          ) : (
            <p className={styles.notice}>
              No documents are available for this submission.
            </p>
          )}

          {earlierDocuments.length > 0 && (
            <details className={styles.disclosure}>
              <summary>Earlier documents ({earlierDocuments.length})</summary>
              <DocumentList documents={earlierDocuments} />
            </details>
          )}
        </section>

        <div className={styles.actions}>
          {needsDecision && submittedAt && currentDocuments.length > 0 && (
            <VerificationActions
              providerId={detail.providerId}
              submittedAt={submittedAt}
              documents={currentDocuments}
              canApprove={currentDocuments.every(({ documentUrl }) =>
                Boolean(documentUrl),
              )}
              reloadHref={caseHref}
            />
          )}

          {reviewStatus && reviewStatus !== "pending" && reviewUpdatedAt && (
            <div className={styles.notice}>
              <h2>Review outcome</h2>
              <p>
                {statusLabels[reviewStatus] ?? "Status unavailable"}{" "}
                <time dateTime={reviewUpdatedAt}>
                  {reviewDate(reviewUpdatedAt)}
                </time>
              </p>
            </div>
          )}

          <Link className={styles.back} href={auditHref({ family: "verification", reference: detail.providerId })} prefetch={false}>
            Verification audit log <ArrowRight size={16} aria-hidden="true" />
          </Link>

          {(detail.providerEmail || detail.providerPhone) && (
            <details className={styles.disclosure}>
              <summary>Provider details</summary>
              <dl className={styles.contacts}>
                {detail.providerEmail && (
                  <div>
                    <dt>Email</dt>
                    <dd>{detail.providerEmail}</dd>
                  </div>
                )}
                {detail.providerPhone && (
                  <div>
                    <dt>Phone</dt>
                    <dd>{detail.providerPhone}</dd>
                  </div>
                )}
              </dl>
            </details>
          )}
        </div>
      </div>
    </article>
  );
}
