"use client";

import Link from "next/link";
import { ChevronDown, Search } from "lucide-react";
import { useState } from "react";
import { auditPath, type AuditFilters } from "./audit-view";
import styles from "./audit.module.css";

type Issues = Partial<Record<keyof AuditFilters, string>>;
type Category = { id: string; label: string };
type Action = Category & { family: string };

function FieldError({ field, message }: { field: string; message?: string }) {
  return message ? <span id={`audit-error-${field}`} className={styles.error}>{message}</span> : null;
}

function fieldErrorProps(field: keyof Issues, issues: Issues, hint?: string) {
  return {
    "aria-invalid": issues[field] ? true : undefined,
    "aria-describedby": issues[field] ? `audit-error-${field}` : hint,
  };
}

const uuidPattern = "\\s*[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}\\s*";

export function AuditFilterForm({ filters, issues, categories, actions }: {
  filters: AuditFilters;
  issues: Issues;
  categories: Category[];
  actions: Action[];
}) {
  const [family, setFamily] = useState<string>(filters.family);
  const [action, setAction] = useState<string>(filters.action ?? "");
  const [advanced, setAdvanced] = useState(Boolean(filters.action || filters.actor || filters.from || filters.to ||
    issues.action || issues.actor || issues.from || issues.to));
  const hasFilters = filters.family !== "all" || filters.action || filters.reference || filters.actor ||
    filters.from || filters.to;
  const invalid = Object.values(issues).some(Boolean);

  return (
    <form action={auditPath} method="get" className={styles.filters} aria-label="Filter audit events">
      <div className={styles.basicFields}>
        <div className={styles.field}>
          <label htmlFor="audit-family">Category</label>
          <select id="audit-family" name="family" value={family} {...fieldErrorProps("family", issues)}
            onChange={(event) => {
              const selected = event.target.value;
              setFamily(selected);
              if (selected !== "all" && actions.find((item) => item.id === action)?.family !== selected) setAction("");
            }}>
            {categories.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
          </select>
          <FieldError field="family" message={issues.family} />
        </div>
        <div className={styles.field}>
          <label htmlFor="audit-reference">Event or record ID</label>
          <input id="audit-reference" name="reference" type="search" defaultValue={filters.reference ?? ""}
            maxLength={48} pattern={uuidPattern} title="Enter the full event or record ID."
            autoComplete="off" spellCheck={false} {...fieldErrorProps("reference", issues)} />
          <FieldError field="reference" message={issues.reference} />
        </div>
      </div>

      <details className={styles.moreFilters} open={advanced}
        onToggle={(event) => setAdvanced(event.currentTarget.open)}>
        <summary>More filters <ChevronDown size={16} aria-hidden="true" /></summary>
        <div className={styles.extraFields}>
          <div className={styles.field}>
            <label htmlFor="audit-action">Action</label>
            <select id="audit-action" name="action" value={action} onChange={(event) => setAction(event.target.value)}
              {...fieldErrorProps("action", issues)}>
              <option value="">All actions</option>
              {categories.filter((category) => family === "all" || family === category.id).map(({ id, label }) => {
                const items = actions.filter((item) => item.family === id);
                return items.length > 0 && <optgroup key={id} label={label}>
                  {items.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
                </optgroup>;
              })}
            </select>
            <FieldError field="action" message={issues.action} />
          </div>
          <div className={styles.field}>
            <label htmlFor="audit-actor">Actor ID</label>
            <input id="audit-actor" name="actor" type="search" defaultValue={filters.actor ?? ""}
              maxLength={48} pattern={uuidPattern} title="Enter the full actor ID."
              autoComplete="off" spellCheck={false} {...fieldErrorProps("actor", issues)} />
            <FieldError field="actor" message={issues.actor} />
          </div>
          {([ ["from", "From date"], ["to", "To date"] ] as const).map(([name, label]) =>
            <div className={styles.field} key={name}>
              <label htmlFor={`audit-${name}`}>{label}</label>
              <input id={`audit-${name}`} name={name} type="date" defaultValue={filters[name] ?? ""}
                {...fieldErrorProps(name, issues, "audit-date-note")} />
              <FieldError field={name} message={issues[name]} />
            </div>,
          )}
          <p id="audit-date-note" className={styles.dateNote}>Dates include the full day in East Africa Time.</p>
        </div>
      </details>

      <div className={styles.filterActions}>
        <button type="submit" className={styles.apply}><Search size={16} aria-hidden="true" /> Apply filters</button>
        {(hasFilters || invalid) && <Link className={styles.textLink} href={auditPath} prefetch={false}>Clear filters</Link>}
      </div>
      <FieldError field="before" message={issues.before} />
    </form>
  );
}
