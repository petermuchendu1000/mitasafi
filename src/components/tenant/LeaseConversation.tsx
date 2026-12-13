"use client";

import Link from "next/link";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { sendLeaseMessage } from "@/app/dashboard/rent/messages/actions";
import type { LeaseMessage } from "@/lib/tenant/lease-messages";
import { leaseConversationHref } from "./lease-conversation-view";

const messageLimit = 2_000;
const panelClass = "rounded-xl border border-gray-200 bg-white p-4 sm:p-5";
const linkClass =
  "inline-flex min-h-11 items-center rounded-md text-sm font-semibold text-brand-700 underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700";
const timeFormat = new Intl.DateTimeFormat("en-KE", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Africa/Nairobi",
});

type MessageDraft = { requestKey: string; body: string };
type Receipt = { kind: "success" | "error"; message: string };

function MessageComposer({
  leaseId,
  canSend,
  readOnlyNote,
  latestMessagesPath,
}: {
  leaseId: string;
  canSend: boolean;
  readOnlyNote?: ReactNode;
  latestMessagesPath?: string;
}) {
  const id = useId();
  const draft = useRef<MessageDraft | null>(null);
  const inFlight = useRef(false);
  const feedback = useRef<HTMLParagraphElement>(null);
  const [body, setBody] = useState("");
  const [pending, setPending] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [receipt, setReceipt] = useState<Receipt | null>(null);

  useEffect(() => {
    if (receipt) feedback.current?.focus();
  }, [receipt]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSend || inFlight.current) return;

    const cleanBody = body.replace(/\r\n?/g, "\n").trim();
    if (cleanBody.length === 0 || [...cleanBody].length > messageLimit) {
      setReceipt({
        kind: "error",
        message: "Enter a message of up to 2,000 characters.",
      });
      return;
    }

    inFlight.current = true;
    setPending(true);
    setReceipt(null);
    try {
      draft.current ??= { requestKey: crypto.randomUUID(), body: cleanBody };
      const response = await sendLeaseMessage(leaseId, draft.current);
      switch (response.outcome) {
        case "sent":
        case "existing":
          draft.current = null;
          setUncertain(false);
          setBody("");
          setReceipt({
            kind: "success",
            message:
              response.outcome === "sent"
                ? "Message sent."
                : "This message was already sent.",
          });
          break;
        case "invalid":
        case "conflict":
          draft.current = null;
          setUncertain(false);
          setReceipt({
            kind: "error",
            message:
              response.outcome === "invalid"
                ? "Check your message and try again."
                : "This request matches a different message. Check the history before sending again.",
          });
          break;
        case "disabled":
        case "not_available":
        case "error":
          setUncertain(true);
          setReceipt({
            kind: "error",
            message:
              response.outcome === "disabled"
                ? "Messaging is turned off. Your draft is still here."
                : response.outcome === "not_available"
                  ? "This conversation is unavailable. Your draft is still here."
                  : "We couldn’t confirm sending. Retry to check the same message.",
          });
          break;
      }
    } catch {
      const requestStarted = draft.current !== null;
      setUncertain(requestStarted);
      setReceipt({
        kind: "error",
        message: requestStarted
          ? "We couldn’t confirm sending. Retry to check the same message."
          : "Sending couldn’t start. Try again.",
      });
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }

  return (
    <section
      aria-labelledby={`${id}-heading`}
      className={`${panelClass} space-y-3`}
    >
      <h2
        id={`${id}-heading`}
        className="text-base font-semibold text-gray-900"
      >
        {canSend ? "Send a message" : "Read-only conversation"}
      </h2>
      {canSend ? (
        <form
          aria-labelledby={`${id}-heading`}
          aria-busy={pending}
          className="space-y-3"
          onSubmit={submit}
        >
          <div className="space-y-1">
            <label
              className="block text-sm font-medium text-gray-800"
              htmlFor={`${id}-message`}
            >
              Message
            </label>
            <textarea
              id={`${id}-message`}
              value={body}
              onChange={(event) => setBody(event.target.value)}
              className="w-full resize-y rounded-lg border border-gray-300 bg-white px-3 py-2 text-base text-gray-900 read-only:bg-gray-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-700 sm:text-sm"
              required
              rows={4}
              maxLength={messageLimit * 2}
              aria-describedby={`${id}-count`}
              readOnly={pending || uncertain}
            />
            <p
              id={`${id}-count`}
              className="text-xs tabular-nums text-gray-600"
            >
              {[...body].length.toLocaleString("en-KE")} / 2,000 characters
            </p>
          </div>
          <button
            type="submit"
            disabled={pending}
            className="action-primary min-h-11 rounded-lg px-4 py-2 text-sm font-semibold disabled:opacity-60"
          >
            {pending ? "Sending…" : uncertain ? "Retry send" : "Send message"}
          </button>
        </form>
      ) : (
        <div className="text-sm leading-relaxed text-gray-700">
          {readOnlyNote ?? <p>You can still read earlier messages.</p>}
        </div>
      )}
      {receipt && (
        <p
          ref={feedback}
          tabIndex={-1}
          role={receipt.kind === "success" ? "status" : "alert"}
          className={`rounded-lg p-3 text-sm ${receipt.kind === "success" ? "bg-brand-50 text-brand-800" : "bg-red-50 text-red-800"}`}
        >
          {receipt.message}
        </p>
      )}
      {receipt?.kind === "success" && latestMessagesPath && (
        <Link href={latestMessagesPath} prefetch={false} className={linkClass}>
          View latest messages
        </Link>
      )}
    </section>
  );
}

export function LeaseConversation({
  leaseId,
  participant,
  canSend,
  hasMessages,
  messages,
  nextMessageId,
  conversationPath,
  showBackToLatest = false,
  readOnlyNote,
}: {
  leaseId: string;
  participant: "owner" | "resident";
  canSend: boolean;
  hasMessages: boolean;
  messages: readonly LeaseMessage[];
  nextMessageId: string | null;
  conversationPath: string;
  showBackToLatest?: boolean;
  readOnlyNote?: ReactNode;
}) {
  const historyHeading = useId();
  return (
    <div className="min-w-0 space-y-4">
      <MessageComposer
        key={leaseId}
        leaseId={leaseId}
        canSend={canSend}
        readOnlyNote={readOnlyNote}
        latestMessagesPath={showBackToLatest ? conversationPath : undefined}
      />
      <section
        aria-labelledby={historyHeading}
        className={`${panelClass} min-w-0 space-y-4`}
      >
        <div className="flex flex-wrap items-baseline justify-between gap-x-4">
          <h2
            id={historyHeading}
            className="text-base font-semibold text-gray-900"
          >
            Message history
          </h2>
          {(nextMessageId || showBackToLatest) && (
            <nav
              aria-label="Message history pages"
              className="flex flex-wrap gap-x-4"
            >
              {nextMessageId && (
                <Link
                  href={leaseConversationHref(conversationPath, nextMessageId)}
                  prefetch={false}
                  className={linkClass}
                >
                  Older messages
                </Link>
              )}
              {showBackToLatest && (
                <Link
                  href={conversationPath}
                  prefetch={false}
                  className={linkClass}
                >
                  Back to latest messages
                </Link>
              )}
            </nav>
          )}
        </div>
        {messages.length > 0 ? (
          <ol className="space-y-3">
            {[...messages].reverse().map((message) => {
              const isOwnMessage = participant === message.sender;
              const sentAt = new Date(message.sentAt);
              return (
                <li
                  key={message.id}
                  className={`min-w-0 rounded-lg border px-3 py-3 sm:px-4 ${isOwnMessage ? "border-brand-100 bg-brand-50" : "border-gray-200 bg-gray-50"}`}
                >
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                    <span className="text-sm font-semibold text-gray-900">
                      {isOwnMessage
                        ? "You"
                        : message.sender === "owner"
                          ? "Landlord"
                          : "Resident"}
                    </span>
                    {Number.isFinite(sentAt.getTime()) && (
                      <time
                        dateTime={message.sentAt}
                        className="text-xs text-gray-600"
                      >
                        {timeFormat.format(sentAt)} EAT
                      </time>
                    )}
                  </div>
                  <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-gray-800 [overflow-wrap:anywhere]">
                    {message.body}
                  </p>
                </li>
              );
            })}
          </ol>
        ) : (
          <p className="text-sm text-gray-600">
            {hasMessages ? "No messages on this page." : "No messages yet."}
          </p>
        )}
      </section>
    </div>
  );
}
