import { randomUUID } from "node:crypto";
import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, Download } from "lucide-react";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { homeFont } from "@/components/landing/home-font";
import { getCachedRoles, getCachedUser } from "@/lib/cache/queries";
import { hasRole } from "@/lib/identity/roles";
import {
  landlordRentEtimsPath,
  rentEtimsDocumentPath,
} from "@/lib/landlord/rent-etims";
import {
  landlordRentEtimsCreditNotes,
  landlordRentEtimsCreditNotesPath,
  rentEtimsCreditNoteDocumentPath,
  rentEtimsCreditNoteReasonLabel,
  rentEtimsCreditNoteStateLabel,
} from "@/lib/landlord/rent-etims-credit-notes";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  formatRentAmount,
  formatRentDate,
  formatRentMonth,
} from "../../../../../rent/rent-display";
import listStyles from "../../tax-invoices.module.css";
import { CancelCreditNote, CreditNoteForm } from "./CreditNoteForms";
import styles from "./credit-notes.module.css";

export const metadata: Metadata = {
  title: "Rent tax credit notes | MitaSafi",
  robots: { index: false },
};
export const dynamic = "force-dynamic";

const uuid = z.string().uuid();

async function readInvoice(actor: string, invoiceId: string) {
  try {
    const { data, error } = await createAdminClient()
      .rpc("get_landlord_rent_etims_credit_notes", {
        p_actor_id: actor,
        p_invoice_id: invoiceId,
      })
      .abortSignal(AbortSignal.timeout(10_000));
    if (error) return { error: true as const };
    if (data === null) return { missing: true as const };
    const parsed = landlordRentEtimsCreditNotes.safeParse(data);
    return parsed.success && parsed.data.invoice.id === invoiceId
      ? { report: parsed.data }
      : { error: true as const };
  } catch {
    return { error: true as const };
  }
}

export default async function LandlordCreditNotes({
  params,
}: {
  params: Promise<{ invoiceId: string }>;
}) {
  const [path, session, roles] = await Promise.all([
    params,
    getCachedUser(),
    getCachedRoles(),
  ]);
  const id = uuid.safeParse(path.invoiceId);
  if (!id.success) notFound();
  const invoiceId = id.data.toLowerCase();
  const href = landlordRentEtimsCreditNotesPath(invoiceId);
  if (session.error || !session.user)
    redirect(`/login?redirectTo=${encodeURIComponent(href)}`);
  if (roles.error || !hasRole(roles.roles, "landlord")) redirect("/dashboard");

  const { report, missing } = await readInvoice(session.user.id, invoiceId);
  if (missing) notFound();

  let unavailableMessage = "A new credit note is unavailable for this invoice.";
  if (report?.remaining === 0) {
    unavailableMessage = "The entire invoice amount has been credited.";
  } else if (
    report?.notes.some((note) => ["queued", "processing"].includes(note.state))
  ) {
    unavailableMessage = "A credit note request is already in progress.";
  } else if (report?.notes.some((note) => note.state === "review")) {
    unavailableMessage = "An existing request needs review.";
  }

  return (
    <article className={`${homeFont.variable} ${listStyles.page}`}>
      <header>
        <Link className={listStyles.link} href={landlordRentEtimsPath}>
          <ArrowLeft size={16} aria-hidden="true" /> Rent tax invoices
        </Link>
        <h1>Tax credit notes</h1>
        {report && (
          <p className={listStyles.muted}>
            {formatRentMonth(report.invoice.month)} rent
            {report.invoice.unit_label
              ? ` · Unit ${report.invoice.unit_label}`
              : ""}
          </p>
        )}
      </header>
      {!report ? (
        <section
          className={listStyles.panel}
          aria-labelledby="credit-unavailable"
        >
          <h2 id="credit-unavailable">Couldn’t load this tax invoice</h2>
          <a className={listStyles.link} href={href}>
            Try again
          </a>
        </section>
      ) : (
        <>
          <section
            className={listStyles.panel}
            aria-labelledby="credit-invoice"
          >
            <h2 id="credit-invoice">Original tax invoice</h2>
            <p className={styles.reference}>
              {report.invoice.invoice_number} · Issued{" "}
              <time dateTime={report.invoice.issued_on}>
                {formatRentDate(report.invoice.issued_on)}
              </time>
            </p>
            <dl className={styles.summary}>
              <div>
                <dt>Original invoice amount</dt>
                <dd>
                  {formatRentAmount(
                    report.invoice.amount,
                    report.invoice.currency,
                  )}
                </dd>
              </div>
              <div>
                <dt>Remaining invoice amount</dt>
                <dd>
                  {formatRentAmount(report.remaining, report.invoice.currency)}
                </dd>
              </div>
            </dl>
            <a
              className={listStyles.link}
              href={rentEtimsDocumentPath(report.invoice.bill_id)}
            >
              <Download size={16} aria-hidden="true" /> Download original
              invoice
            </a>
          </section>
          <section
            className={listStyles.panel}
            aria-labelledby="request-credit-note"
          >
            <h2 id="request-credit-note">Request a credit note</h2>
            <p className={listStyles.muted}>
              A credit note corrects the tax invoice. Rent payments and refunds
              are handled separately.
            </p>
            <CreditNoteForm
              invoiceId={report.invoice.id}
              requestKey={randomUUID()}
              remaining={report.remaining}
              canRequestPartial={report.can_request_partial}
              canRequestFull={report.can_request_full}
              unavailableMessage={unavailableMessage}
            />
          </section>
          <section
            className={listStyles.panel}
            id="credit-note-history"
            aria-labelledby="credit-note-history-heading"
          >
            <h2 id="credit-note-history-heading">Credit note history</h2>
            {report.notes.length === 0 ? (
              <p className={listStyles.muted}>No credit note requests yet.</p>
            ) : (
              <ul className={listStyles.rows}>
                {report.notes.map((note) => (
                  <li key={note.id} className={styles.note}>
                    <div>
                      <h3>
                        {note.kind === "partial"
                          ? "Partial credit note"
                          : "Full credit note"}
                      </h3>
                      <p className={listStyles.muted}>
                        {rentEtimsCreditNoteReasonLabel[note.reason]}
                      </p>
                    </div>
                    <div className={listStyles.invoiceStatus}>
                      <strong>
                        {formatRentAmount(note.amount, report.invoice.currency)}
                      </strong>
                      <p className={listStyles.state} data-state={note.state}>
                        {rentEtimsCreditNoteStateLabel[note.state]}
                      </p>
                    </div>
                    <dl className={listStyles.dates}>
                      <div>
                        <dt>Requested</dt>
                        <dd>
                          <time dateTime={note.requested_on}>
                            {formatRentDate(note.requested_on)}
                          </time>
                        </dd>
                      </div>
                      {note.state === "issued" &&
                        note.issued_on &&
                        note.note_number && (
                          <>
                            <div>
                              <dt>Issued</dt>
                              <dd>
                                <time dateTime={note.issued_on}>
                                  {formatRentDate(note.issued_on)}
                                </time>
                              </dd>
                            </div>
                            <div>
                              <dt>Credit note number</dt>
                              <dd>{note.note_number}</dd>
                            </div>
                          </>
                        )}
                    </dl>
                    {note.state === "queued" && (
                      <CancelCreditNote
                        invoiceId={report.invoice.id}
                        noteId={note.id}
                      />
                    )}
                    {note.state === "issued" && (
                      <a
                        className={listStyles.link}
                        href={rentEtimsCreditNoteDocumentPath(note.id)}
                      >
                        <Download size={16} aria-hidden="true" /> Download
                        credit note
                        <span className="sr-only"> {note.note_number}</span>
                      </a>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </article>
  );
}
