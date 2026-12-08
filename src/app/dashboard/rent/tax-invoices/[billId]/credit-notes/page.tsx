import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft, Download } from "lucide-react";
import { z } from "zod";
import { CustomerDashboardShell } from "@/components/dashboard/services";
import { homeFont } from "@/components/landing/home-font";
import {
  rentEtimsDocumentPath,
  rentEtimsInvoice,
  tenantRentEtimsPath,
} from "@/lib/landlord/rent-etims";
import {
  rentEtimsCreditNoteDocumentPath,
  rentEtimsCreditNoteReasonLabel,
  tenantRentEtimsCreditNotes,
  tenantRentEtimsCreditNotesPath,
} from "@/lib/landlord/rent-etims-credit-notes";
import { getCustomerUnreadMessageCount } from "@/lib/services/dashboard";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import {
  formatRentAmount,
  formatRentDate,
  formatRentMonth,
} from "../../../rent-display";
import styles from "../../tax-invoices.module.css";

export const metadata: Metadata = {
  title: "Rent tax credit notes | MitaSafi",
  robots: { index: false },
};
export const dynamic = "force-dynamic";

async function loadCredits(actor: string, billId: string) {
  try {
    const admin = createAdminClient();
    const [original, adjustments] = await Promise.all([
      admin
        .rpc("get_tenant_rent_etims", { p_actor_id: actor, p_bill_id: billId })
        .abortSignal(AbortSignal.timeout(7_000)),
      admin
        .rpc("get_tenant_rent_etims_credit_notes", {
          p_actor_id: actor,
          p_bill_id: billId,
        })
        .abortSignal(AbortSignal.timeout(7_000)),
    ]);
    if (original.error || adjustments.error) return { state: "error" } as const;
    if (original.data === null || adjustments.data === null)
      return { state: "missing" } as const;
    const invoice = rentEtimsInvoice.safeParse(original.data);
    const credits = tenantRentEtimsCreditNotes.safeParse(adjustments.data);
    if (!invoice.success || !credits.success || invoice.data.bill_id !== billId)
      return { state: "error" } as const;
    if (invoice.data.state !== "issued") return { state: "missing" } as const;
    return {
      state: "ready",
      invoice: invoice.data,
      notes: credits.data.notes,
    } as const;
  } catch {
    return { state: "error" } as const;
  }
}

export default async function TenantCreditNotesPage({
  params,
}: {
  params: Promise<{ billId: string }>;
}) {
  const parsed = z
    .string()
    .uuid()
    .safeParse((await params).billId);
  if (!parsed.success) notFound();
  const billId = parsed.data.toLowerCase();
  const path = tenantRentEtimsCreditNotesPath(billId);
  const client = await createClient();
  const {
    data: { user },
    error,
  } = await client.auth.getUser();
  if (error || !user) redirect(`/login?redirectTo=${encodeURIComponent(path)}`);

  const [{ data: profile }, unreadMessageCount, credits] = await Promise.all([
    client
      .from("profiles")
      .select("full_name,email,avatar_url")
      .eq("id", user.id)
      .maybeSingle(),
    getCustomerUnreadMessageCount(user.id),
    loadCredits(user.id, billId),
  ]);
  if (credits.state === "missing") notFound();
  const shell = {
    userId: user.id,
    name: profile?.full_name || user.email?.split("@")[0] || "You",
    email: profile?.email || user.email || "",
    avatarUrl: profile?.avatar_url ?? null,
    unreadMessageCount,
  };

  return (
    <CustomerDashboardShell profile={shell}>
      <article className={`${homeFont.variable} ${styles.page}`}>
        <header className={styles.heading}>
          <Link href={tenantRentEtimsPath} className={styles.link}>
            <ArrowLeft size={16} aria-hidden="true" /> Rent tax invoices
          </Link>
          <h1>Tax credit notes</h1>
        </header>
        {credits.state === "error" ? (
          <div className={styles.empty}>
            <p>Couldn’t load the credit notes.</p>
            <a className={styles.link} href={path}>
              Try again
            </a>
          </div>
        ) : (
          <>
            <section
              className={styles.row}
              aria-labelledby="original-tax-invoice"
            >
              <h2 id="original-tax-invoice" className={styles.amount}>
                {formatRentMonth(credits.invoice.month)} rent
              </h2>
              <p className={styles.reference}>
                Original invoice {credits.invoice.invoice_number}
              </p>
              <a className={styles.link} href={rentEtimsDocumentPath(billId)}>
                <Download size={16} aria-hidden="true" /> Download original
                invoice
              </a>
            </section>
            {credits.notes.length === 0 ? (
              <p className={styles.empty}>
                No credit notes have been issued for this invoice.
              </p>
            ) : (
              <ul className={styles.list}>
                {credits.notes.map((note) => (
                  <li className={styles.row} key={note.id}>
                    <div className={styles.rowHeader}>
                      <h2>
                        {note.kind === "full"
                          ? "Full credit note"
                          : "Partial credit note"}
                      </h2>
                      <strong>{formatRentAmount(note.amount)}</strong>
                    </div>
                    <p className={styles.detail}>
                      {rentEtimsCreditNoteReasonLabel[note.reason]}
                    </p>
                    <p className={styles.detail}>
                      Issued{" "}
                      <time dateTime={note.issued_on}>
                        {formatRentDate(note.issued_on)}
                      </time>
                    </p>
                    <p className={styles.reference}>{note.note_number}</p>
                    <a
                      href={rentEtimsCreditNoteDocumentPath(note.id)}
                      className={styles.link}
                    >
                      <Download size={16} aria-hidden="true" /> Download credit
                      note
                      <span className="sr-only"> {note.note_number}</span>
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </article>
    </CustomerDashboardShell>
  );
}
