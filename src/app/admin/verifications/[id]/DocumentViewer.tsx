"use client";

import { ExternalLink, FileText, ImageOff, X, ZoomIn } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useRef, useState, useTransition } from "react";
import { documentName, reviewDate } from "./review-format";
import styles from "./document-viewer.module.css";

interface DocumentViewerProps {
  document: {
    id: string;
    documentType: string;
    documentUrl: string | null;
    status: string;
    rejectionReason: string | null;
    reviewedAt: string | null;
    createdAt: string;
  };
}

const statusLabels: Record<string, string> = {
  draft: "Draft",
  pending: "Needs review",
  approved: "Approved",
  rejected: "Corrections requested",
};

function privateDocumentUrl(value: string | null): URL | null {
  const storageBase = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!value || !storageBase) return null;

  try {
    const url = new URL(value);
    const storage = new URL(storageBase);
    const signedPath = `${storage.pathname.replace(/\/$/, "")}/storage/v1/object/sign/provider-documents/`;
    if (
      (url.protocol !== "https:" && url.protocol !== "http:") ||
      url.origin !== storage.origin ||
      url.username ||
      url.password ||
      !url.pathname.startsWith(signedPath) ||
      url.pathname.length === signedPath.length ||
      !url.searchParams.get("token")
    ) {
      return null;
    }

    return url;
  } catch {
    return null;
  }
}

function DocumentTime({
  label,
  value,
}: {
  label: string;
  value: string | null;
}) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;

  return (
    <span>
      {label} <time dateTime={value}>{reviewDate(value)}</time>
    </span>
  );
}

export function DocumentViewer({ document: doc }: DocumentViewerProps) {
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();
  const [zoomOpen, setZoomOpen] = useState(false);
  const [failedPreviewUrl, setFailedPreviewUrl] = useState<string | null>(null);
  const titleId = useId();
  const dialogTitleId = useId();
  const title = useRef<HTMLHeadingElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);

  const name = documentName(doc.documentType);
  const signed = privateDocumentUrl(doc.documentUrl);
  const original = signed?.href;
  const isImage = /\.(jpe?g|png|webp|gif|avif)$/i.test(signed?.pathname ?? "");
  const isPdf = /\.pdf$/i.test(signed?.pathname ?? "");
  const previewFailed = original !== undefined && failedPreviewUrl === original;

  function zoom() {
    const viewer = dialog.current;
    if (!viewer || viewer.open) return;

    viewer.showModal();
    setZoomOpen(true);
    closeButton.current?.focus();
  }

  function restoreFocus() {
    setZoomOpen(false);
    (trigger.current ?? title.current)?.focus({ preventScroll: true });
  }

  return (
    <article className={styles.card} aria-labelledby={titleId}>
      <header className={styles.cardHeader}>
        <div className={styles.identity}>
          <h3 id={titleId} ref={title} tabIndex={-1}>
            {name}
          </h3>
          <DocumentTime label="Uploaded" value={doc.createdAt} />
        </div>
        <span className={styles.status} data-status={doc.status}>
          {statusLabels[doc.status] ?? "Unknown status"}
        </span>
      </header>

      {original && isImage && !previewFailed ? (
        <button
          ref={trigger}
          type="button"
          className={styles.preview}
          aria-haspopup="dialog"
          aria-label={`Enlarge ${name}`}
          onClick={zoom}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={original}
            alt=""
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            onError={() => setFailedPreviewUrl(original)}
          />
          <span className={styles.zoomHint}>
            <ZoomIn size={16} aria-hidden="true" /> Enlarge
          </span>
        </button>
      ) : (
        <div
          className={styles.placeholder}
          role={previewFailed ? "status" : undefined}
        >
          {isPdf ? (
            <FileText size={20} aria-hidden="true" />
          ) : (
            <ImageOff size={20} aria-hidden="true" />
          )}
          <p>
            {isPdf
              ? "PDF document"
              : original
                ? "Preview unavailable"
                : "Document unavailable"}
          </p>
        </div>
      )}

      {doc.rejectionReason && (
        <div className={styles.correction}>
          <p>Requested correction</p>
          <p>{doc.rejectionReason}</p>
        </div>
      )}

      <footer className={styles.footer}>
        <DocumentTime label="Reviewed" value={doc.reviewedAt} />
        <div className={styles.actions}>
          {(!original || previewFailed) && (
            <button
              type="button"
              className={styles.control}
              disabled={refreshing}
              onClick={() => startRefresh(() => router.refresh())}
            >
              {refreshing ? "Reloading…" : "Reload preview"}
            </button>
          )}
          {original && (
            <a
              className={styles.control}
              href={original}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`Open original ${name} (opens in a new tab)`}
            >
              Open original <ExternalLink size={15} aria-hidden="true" />
            </a>
          )}
        </div>
      </footer>

      {original && isImage && (
        <dialog
          ref={dialog}
          className={styles.dialog}
          aria-labelledby={dialogTitleId}
          onClose={restoreFocus}
          onCancel={(event) => {
            event.preventDefault();
            event.currentTarget.close();
          }}
          onClick={(event) => {
            if (event.target === event.currentTarget)
              event.currentTarget.close();
          }}
        >
          <div>
            <header className={styles.dialogHeader}>
              <h2 id={dialogTitleId}>{name} preview</h2>
              <button
                ref={closeButton}
                type="button"
                className={styles.close}
                aria-label="Close preview"
                onClick={() => dialog.current?.close()}
              >
                <X size={21} aria-hidden="true" />
              </button>
            </header>
            {zoomOpen && (
              <div className={styles.dialogPreview}>
                {previewFailed ? (
                  <p role="status">
                    Preview unavailable. Close the preview to reload the file.
                  </p>
                ) : (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={original}
                    alt={name}
                    referrerPolicy="no-referrer"
                    onError={() => setFailedPreviewUrl(original)}
                  />
                )}
              </div>
            )}
          </div>
        </dialog>
      )}
    </article>
  );
}
