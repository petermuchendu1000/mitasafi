import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, ArrowRight, ChevronDown } from "lucide-react";
import {
  adminAuditActions,
  adminAuditFamilies,
  listAdminAuditEvents,
  readAdminAuditFilters,
} from "@/lib/services/admin-audit";
import {
  auditActorLabel,
  auditDay,
  auditHref,
  auditMoney,
  auditRecordLink,
  auditStatus,
  auditTime,
  type AuditEvent,
} from "./audit-view";
import { AuditFilterForm } from "./AuditFilterForm";
import styles from "./audit.module.css";

export const metadata: Metadata = { title: "Audit log | MitaSafi Admin" };

type Query = Record<string, string | string[] | undefined>;
const categories = Object.entries(adminAuditFamilies).map(([id, label]) => ({ id, label }));
const actions = Object.entries(adminAuditActions).map(([id, action]) => ({ id, ...action }));

function subjectLabel(subjectType: AuditEvent["subjectType"]) {
  switch (subjectType) {
    case "booking_payment": return "Payment";
    case "provider_payout": return "Payout";
    case "booking_dispute": return "Dispute";
    case "provider":
    case "provider_verification": return "Provider";
    case "review_report": return "Review report";
    case "service_categories": return "Category";
    case "service_subcategories": return "Subcategory";
    case "services": return "Service";
    case "user_roles": return "Role record";
    default: return "Record";
  }
}

function AuditRow({ event }: { event: AuditEvent }) {
  const action = adminAuditActions[event.action];
  const family = adminAuditFamilies[event.family];
  const actor = auditActorLabel(event.actorRole);
  const related = auditRecordLink(event.subjectType, event.subjectId);

  return (
    <li>
      <details className={styles.event}>
        <summary>
          <time className={styles.clock} dateTime={event.occurredAt}>{auditTime(event.occurredAt)}</time>
          <span className={styles.eventHeading}>
            <strong>{action?.label ?? "Other recorded event"}</strong>
            <span>{family} <span aria-hidden="true">·</span> {actor}</span>
          </span>
          <span className={styles.eventDetails}>Event details <ChevronDown size={16} aria-hidden="true" /></span>
        </summary>
        <div className={styles.expanded}>
          <dl className={styles.facts}>
            <div><dt>Event ID</dt><dd>{event.id}</dd></div>
            <div><dt>Time (EAT)</dt><dd><time dateTime={event.occurredAt}>{auditTime(event.occurredAt, true)}</time></dd></div>
            {event.actorId && <div><dt>Actor ID</dt><dd>{event.actorId}</dd></div>}
            {event.subjectId && <div><dt>{subjectLabel(event.subjectType)} ID</dt><dd>{event.subjectId}</dd></div>}
            {(event.previousStatus || event.newStatus) && <div><dt>Status</dt><dd>
              {event.previousStatus && auditStatus(event.previousStatus)}
              {event.previousStatus && event.newStatus && <><span className={styles.srOnly}> changed to </span><ArrowRight size={15} aria-hidden="true" /></>}
              {event.newStatus && auditStatus(event.newStatus)}
            </dd></div>}
            {event.amount != null && event.currency && <div>
              <dt>Recorded amount</dt><dd>{auditMoney(event.amount, event.currency)}</dd>
            </div>}
          </dl>
          {related && <Link className={styles.textLink} href={related.href} prefetch={false}>
            {related.label} <ArrowRight size={15} aria-hidden="true" />
          </Link>}
        </div>
      </details>
    </li>
  );
}

function groupByDate(events: AuditEvent[]) {
  const dates = new Map<string, AuditEvent[]>();
  for (const event of events) {
    const day = auditDay(event.occurredAt);
    const items = dates.get(day);
    if (items) items.push(event);
    else dates.set(day, [event]);
  }
  return dates;
}

export default async function AdminAuditPage({ searchParams }: { searchParams: Promise<Query> }) {
  const { filters, issues } = readAdminAuditFilters(await searchParams);
  const invalid = Object.values(issues).some(Boolean);
  const result = invalid ? null : await listAdminAuditEvents(filters);
  const hasFilters = filters.family !== "all" || filters.action || filters.reference || filters.actor ||
    filters.from || filters.to;

  return (
    <section className={styles.page} aria-labelledby="audit-title">
      <header className={styles.header}>
        <h1 id="audit-title">Audit log</h1>
        <p>Review recorded changes across MitaSafi.</p>
      </header>

      <AuditFilterForm key={auditHref({ ...filters, before: null })}
        filters={filters} issues={issues} categories={categories} actions={actions} />

      {result?.error ? (
        <div className={styles.notice} role="status">
          <strong>Couldn’t load audit events</strong>
          <a className={styles.textLink} href={auditHref(filters)}>Try again</a>
        </div>
      ) : result && (
        <section className={styles.results} aria-label="Audit events">
          {result.data.length === 0 ? (
            <div className={styles.notice}>
              <strong>{filters.before ? "No older events" : hasFilters ? "No events match these filters" : "No audit events yet"}</strong>
            </div>
          ) : (
            <>
              <div className={styles.timelineHeader}>
                <h2>{hasFilters ? "Matching events" : "Recent events"}</h2>
                <p>Newest first · EAT</p>
              </div>
              {Array.from(groupByDate(result.data), ([date, events]) => (
                <section key={date} className={styles.day} aria-label={date}>
                  <h3>{date}</h3>
                  <ul role="list" className={styles.timeline}>{events.map((event) => <AuditRow key={event.id} event={event} />)}</ul>
                </section>
              ))}
            </>
          )}

          {(filters.before || result.next) && (
            <nav aria-label="Audit history pages" className={styles.pagination}>
              {filters.before ? <Link className={styles.textLink}
                href={auditHref({ ...filters, before: null })} prefetch={false}>
                <ArrowLeft size={17} aria-hidden="true" /> Newest events
              </Link> : <span />}
              {result.next && <Link className={styles.textLink}
                href={auditHref({ ...filters, before: result.next })} prefetch={false}>
                Older events <ArrowRight size={17} aria-hidden="true" />
              </Link>}
            </nav>
          )}
        </section>
      )}
    </section>
  );
}
