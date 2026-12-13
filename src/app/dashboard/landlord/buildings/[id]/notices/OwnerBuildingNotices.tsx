"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { BuildingNotice } from "@/lib/tenant/building-notices";
import { publishBuildingNotice, withdrawBuildingNotice } from "./actions";
import {
  buildingNoticeBodyLimit,
  buildingNoticeTitleLimit,
  formatBuildingNoticeTime,
  ownerBuildingNoticesPath,
} from "./view";

const primaryButton =
  "action-primary min-h-11 rounded-lg px-4 py-2 text-sm font-semibold disabled:opacity-60";
const outlineButton =
  "min-h-11 rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-semibold text-gray-800 hover:bg-gray-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 disabled:opacity-60";
const field =
  "w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-base text-gray-900 read-only:bg-gray-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-700 sm:text-sm";
const pageLink =
  "inline-flex min-h-11 items-center rounded-md text-sm font-semibold text-brand-700 underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700";

type Feedback = { kind: "success" | "error"; message: string };
type NoticeDraft = { requestKey: string; title: string; body: string };

function PublishNoticeForm({
  buildingId,
  showBackToLatest,
}: {
  buildingId: string;
  showBackToLatest: boolean;
}) {
  const draft = useRef<NoticeDraft | null>(null);
  const submitting = useRef(false);
  const feedbackRef = useRef<HTMLParagraphElement>(null);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [pending, setPending] = useState(false);
  const [awaitingConfirmation, setAwaitingConfirmation] = useState(false);
  const [result, setResult] = useState<Feedback | null>(null);

  useEffect(() => {
    if (result) feedbackRef.current?.focus();
  }, [result]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;

    const cleanTitle = title.trim();
    const cleanBody = body.trim();
    if (!cleanTitle || !cleanBody) {
      setResult({ kind: "error", message: "Enter a title and message." });
      return;
    }

    submitting.current = true;
    setPending(true);
    setResult(null);
    try {
      draft.current ??= {
        requestKey: crypto.randomUUID(),
        title: cleanTitle,
        body: cleanBody,
      };
      const response = await publishBuildingNotice(buildingId, draft.current);
      if (response.outcome === "published" || response.outcome === "existing") {
        draft.current = null;
        setAwaitingConfirmation(false);
        setTitle("");
        setBody("");
        setResult({
          kind: "success",
          message:
            response.outcome === "published"
              ? "Notice published in My Home."
              : "Request already received. Check the notice list for its current status.",
        });
      } else if (
        response.outcome === "invalid" ||
        response.outcome === "conflict"
      ) {
        draft.current = null;
        setAwaitingConfirmation(false);
        setResult({
          kind: "error",
          message:
            response.outcome === "invalid"
              ? "Check the title and message, then publish again."
              : "This reference belongs to another notice. Check the list before publishing again.",
        });
      } else {
        setAwaitingConfirmation(true);
        setResult({
          kind: "error",
          message:
            response.outcome === "not_available"
              ? "This building is unavailable. Your draft is still here."
              : "We couldn’t confirm publishing. Retry to check the same notice.",
        });
      }
    } catch {
      setAwaitingConfirmation(draft.current !== null);
      setResult({
        kind: "error",
        message: draft.current
          ? "We couldn’t confirm publishing. Retry to check the same notice."
          : "Publishing couldn’t start. Try again.",
      });
    } finally {
      submitting.current = false;
      setPending(false);
    }
  }

  return (
    <section
      aria-labelledby="building-notice-compose"
      className="space-y-4 rounded-xl border border-gray-200 bg-white p-4 sm:p-5"
    >
      <h2
        id="building-notice-compose"
        className="text-base font-semibold text-gray-900"
      >
        New notice
      </h2>
      <form
        aria-labelledby="building-notice-compose"
        aria-busy={pending}
        className="space-y-4"
        onSubmit={submit}
      >
        <div className="space-y-1">
          <label
            htmlFor="notice-title"
            className="block text-sm font-medium text-gray-800"
          >
            Title
          </label>
          <input
            id="notice-title"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            required
            maxLength={buildingNoticeTitleLimit}
            readOnly={pending || awaitingConfirmation}
            className={`${field} min-h-11`}
          />
        </div>
        <div className="space-y-1">
          <label
            htmlFor="notice-body"
            className="block text-sm font-medium text-gray-800"
          >
            Message
          </label>
          <textarea
            id="notice-body"
            value={body}
            onChange={(event) => setBody(event.target.value)}
            required
            rows={5}
            maxLength={buildingNoticeBodyLimit}
            readOnly={pending || awaitingConfirmation}
            aria-describedby="notice-body-length"
            className={`${field} resize-y`}
          />
          <p
            id="notice-body-length"
            className="text-xs tabular-nums text-gray-600"
          >
            {body.length.toLocaleString("en-KE")} /{" "}
            {buildingNoticeBodyLimit.toLocaleString("en-KE")}
          </p>
        </div>
        <button type="submit" disabled={pending} className={primaryButton}>
          {pending
            ? "Publishing…"
            : awaitingConfirmation
              ? "Retry publish"
              : "Publish notice"}
        </button>
      </form>
      {result && (
        <p
          ref={feedbackRef}
          tabIndex={-1}
          role={result.kind === "success" ? "status" : "alert"}
          className={`rounded-lg p-3 text-sm ${result.kind === "success" ? "bg-brand-50 text-brand-800" : "bg-red-50 text-red-800"}`}
        >
          {result.message}
        </p>
      )}
      {result?.kind === "success" && showBackToLatest && (
        <Link
          href={ownerBuildingNoticesPath(buildingId)}
          prefetch={false}
          className={pageLink}
        >
          View latest notices
        </Link>
      )}
    </section>
  );
}

function NoticeCard({
  buildingId,
  notice,
  observedAt,
}: {
  buildingId: string;
  notice: BuildingNotice;
  observedAt: number;
}) {
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [removed, setRemoved] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const withdrawing = useRef(false);
  const returnFocus = useRef(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const receiptRef = useRef<HTMLParagraphElement>(null);
  const withdrawn = removed || notice.withdrawnAt !== null;
  const expired = Date.parse(notice.expiresAt) <= observedAt;
  const visible = !withdrawn && !expired;
  const label = withdrawn ? "Withdrawn" : expired ? "Expired" : "Published";

  useEffect(() => {
    if (removed) receiptRef.current?.focus();
    else if (confirming) cancelRef.current?.focus();
    else if (returnFocus.current) {
      returnFocus.current = false;
      triggerRef.current?.focus();
    }
  }, [confirming, removed]);

  async function confirmWithdraw() {
    if (withdrawing.current) return;
    withdrawing.current = true;
    setPending(true);
    setMessage(null);
    try {
      const response = await withdrawBuildingNotice(buildingId, notice.id);
      if (response.outcome === "withdrawn") {
        setRemoved(true);
        setConfirming(false);
        return;
      }
      setMessage(
        response.outcome === "not_available"
          ? "This notice is unavailable. Reload to check its current status."
          : "We couldn’t confirm withdrawal. Try again.",
      );
    } catch {
      setMessage("We couldn’t confirm withdrawal. Try again.");
    } finally {
      withdrawing.current = false;
      setPending(false);
    }
  }

  return (
    <li className="min-w-0 rounded-xl border border-gray-200 bg-white p-4 sm:p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 className="min-w-0 text-base font-semibold text-gray-900 [overflow-wrap:anywhere]">
          {visible ? (notice.title ?? "Notice") : `${label} notice`}
        </h3>
        <span className="rounded-md border border-gray-200 px-2 py-0.5 text-xs font-medium text-gray-700">
          {label}
        </span>
      </div>
      <p className="mt-2 text-sm text-gray-600">
        Published{" "}
        <time dateTime={notice.publishedAt}>
          {formatBuildingNoticeTime(notice.publishedAt)}
        </time>
      </p>
      {!withdrawn && (
        <p className="mt-1 text-sm text-gray-600">
          {expired ? "Expired" : "Visible until"}{" "}
          <time dateTime={notice.expiresAt}>
            {formatBuildingNoticeTime(notice.expiresAt)}
          </time>
        </p>
      )}
      {visible &&
        (notice.body ? (
          <p className="mt-4 whitespace-pre-wrap text-sm leading-relaxed text-gray-800 [overflow-wrap:anywhere]">
            {notice.body}
          </p>
        ) : (
          <p className="mt-4 text-sm text-gray-600">Message unavailable.</p>
        ))}

      {removed && (
        <p
          ref={receiptRef}
          tabIndex={-1}
          role="status"
          className="mt-3 text-sm font-medium text-brand-800"
        >
          Notice withdrawn from My Home.
        </p>
      )}

      {visible && !confirming && (
        <button
          ref={triggerRef}
          type="button"
          onClick={() => setConfirming(true)}
          className={`${outlineButton} mt-4`}
          aria-label={
            notice.title ? `Withdraw notice ${notice.title}` : "Withdraw notice"
          }
        >
          Withdraw notice
        </button>
      )}
      {visible && confirming && (
        <div
          className="mt-4 space-y-3 rounded-lg border border-gray-200 bg-gray-50 p-3"
          aria-busy={pending}
        >
          <p className="text-sm text-gray-800">
            Withdraw this notice from residents’ My Home?
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              ref={cancelRef}
              type="button"
              disabled={pending}
              onClick={() => {
                returnFocus.current = true;
                setConfirming(false);
                setMessage(null);
              }}
              className={outlineButton}
            >
              Keep notice
            </button>
            <button
              type="button"
              disabled={pending}
              onClick={confirmWithdraw}
              className="min-h-11 rounded-lg bg-red-700 px-4 py-2 text-sm font-semibold text-white hover:bg-red-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-700 disabled:opacity-60"
            >
              {pending ? "Withdrawing…" : "Confirm withdrawal"}
            </button>
          </div>
          {message && (
            <p role="alert" className="text-sm text-red-700">
              {message}
            </p>
          )}
        </div>
      )}
    </li>
  );
}

export function OwnerBuildingNotices({
  buildingId,
  notices,
  observedAt,
  showBackToLatest = false,
  nextNoticeId,
}: {
  buildingId: string;
  notices: readonly BuildingNotice[];
  observedAt: number;
  showBackToLatest?: boolean;
  nextNoticeId?: string | null;
}) {
  return (
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
      <PublishNoticeForm
        buildingId={buildingId}
        showBackToLatest={showBackToLatest}
      />
      <section
        aria-labelledby="building-notice-list"
        className="min-w-0 space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-x-4">
          <h2
            id="building-notice-list"
            className="text-base font-semibold text-gray-900"
          >
            Notices
          </h2>
          {showBackToLatest && (
            <Link
              href={ownerBuildingNoticesPath(buildingId)}
              prefetch={false}
              className={pageLink}
            >
              Back to latest
            </Link>
          )}
        </div>
        {notices.length ? (
          <ul aria-label="Building notices" className="space-y-3">
            {notices.map((notice) => (
              <NoticeCard
                key={notice.id}
                buildingId={buildingId}
                notice={notice}
                observedAt={observedAt}
              />
            ))}
          </ul>
        ) : (
          <p className="rounded-xl border border-gray-200 bg-white p-4 text-sm text-gray-700">
            No notices yet.
          </p>
        )}
        {nextNoticeId && (
          <nav aria-label="Notice pages" className="flex justify-end">
            <Link
              href={ownerBuildingNoticesPath(buildingId, nextNoticeId)}
              prefetch={false}
              className={pageLink}
            >
              Older notices
            </Link>
          </nav>
        )}
      </section>
    </div>
  );
}
