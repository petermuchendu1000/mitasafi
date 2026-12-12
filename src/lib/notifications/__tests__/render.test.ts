import { renderNotice } from "../render";
import type { PlannedNotice } from "../plan";
import { siteUrl } from "@/lib/site/urls";

function notice(over: Partial<PlannedNotice> = {}): PlannedNotice {
  return {
    kind: "invoice_due_soon",
    landlordId: "ll1",
    recipientKind: "tenant",
    tenantId: "t1",
    toEmail: "tenant@example.test",
    subjectType: "lease",
    subjectId: "l1",
    period: "2026-11",
    dedupeKey: "k",
    data: {
      tenant: "Wanjiru Kariuki",
      unit: "A101",
      building: "Riverside Court",
      rent: 85000,
      balance: 85000,
      dueDate: "2026-11-23",
      daysUntilDue: 3,
      daysLate: 9,
      endDate: "2027-01-31",
      daysLeft: 66,
    },
    ...over,
  } as PlannedNotice;
}

const KINDS: PlannedNotice["kind"][] = [
  "invoice_due_soon",
  "invoice_due_day",
  "invoice_late",
  "lease_expiring",
];

describe("every notice renders", () => {
  it.each(KINDS)("produces a subject, text and html for %s", (kind) => {
    const r = renderNotice(notice({ kind }));
    expect(r.subject.length).toBeGreaterThan(5);
    expect(r.text.length).toBeGreaterThan(40);
    expect(r.html).toContain("<!doctype html>");
    // Both parts must carry the facts. A text part that says less than the
    // HTML is what a plain-text mail client shows.
    expect(r.text).toContain("A101");
  });

  it("renders the landlord's arrears summary", () => {
    const r = renderNotice(
      notice({
        kind: "overdue_summary",
        recipientKind: "landlord",
        tenantId: null,
        subjectType: "portfolio",
        subjectId: null,
        data: { leasesBehind: 2, totalOwed: 165000, month: "2026-11" },
      }),
    );
    expect(r.subject).toBe("2 leases behind on rent");
    expect(r.text).toContain("KES 165,000");
  });

  it("says 'lease' not 'leases' for one", () => {
    const r = renderNotice(
      notice({
        kind: "overdue_summary",
        recipientKind: "landlord",
        tenantId: null,
        subjectType: "portfolio",
        subjectId: null,
        data: { leasesBehind: 1, totalOwed: 85000, month: "2026-11" },
      }),
    );
    expect(r.subject).toBe("1 lease behind on rent");
  });
});

describe("what goes in the message", () => {
  it("never accuses a tenant outright of not paying", () => {
    // The late notice is the one capable of damage. It states what has not
    // been RECORDED and says so, because a tenant who paid in cash this
    // morning will read it before the landlord has written anything down.
    const r = renderNotice(notice({ kind: "invoice_late" }));
    expect(r.text).toContain("has not been recorded as received");
    expect(r.text).toContain("your landlord may not have recorded it yet");
  });

  it("tells a tenant MitaSafi will never ask for their PIN", () => {
    const r = renderNotice(notice({ kind: "invoice_late" }));
    expect(r.text).toContain("never ask you for your M-Pesa PIN");
    expect(r.html).toContain("never ask you for your M-Pesa PIN");
  });

  it("tells a tenant the landlord controls these messages", () => {
    // MitaSafi cannot unsubscribe somebody from their own landlord.
    const r = renderNotice(notice({}));
    expect(r.text).toContain("speak to your landlord");
  });

  it("tells a landlord where to turn them off", () => {
    const r = renderNotice(
      notice({
        kind: "overdue_summary",
        recipientKind: "landlord",
        tenantId: null,
        subjectType: "portfolio",
        subjectId: null,
        data: { leasesBehind: 1, totalOwed: 1, month: "2026-11" },
      }),
    );
    expect(r.text).toContain("turn these off under Settings");
  });

  it("ESCAPES a name that contains markup", () => {
    // Tenant names are typed by people and land in an HTML email.
    const r = renderNotice(
      notice({
        data: { ...notice().data, tenant: '<img src=x onerror="alert(1)">' },
      }),
    );
    expect(r.html).not.toContain("<img src=x");
    expect(r.html).toContain("&lt;img");
  });

  it("escapes a building name too, not just the tenant", () => {
    const r = renderNotice(
      notice({
        data: { ...notice().data, building: "<script>bad()</script>" },
      }),
    );
    expect(r.html).not.toContain("<script>bad()");
  });
});

describe("the application notice", () => {
  const applied = (over: Record<string, string> = {}) =>
    renderNotice({
      kind: "application_submitted",
      landlordId: "ll1",
      recipientKind: "landlord",
      tenantId: null,
      toEmail: "landlord@example.test",
      subjectType: "lease",
      subjectId: "listing-1",
      period: null,
      dedupeKey: "k",
      data: {
        applicant: "Wanjiru Kariuki",
        listing: "2 bed in Kilimani",
        area: "Kilimani",
        ...over,
      },
    } as PlannedNotice);

  it("names the applicant and the listing", () => {
    const r = applied();
    expect(r.subject).toBe("New application for 2 bed in Kilimani");
    expect(r.text).toContain(
      "Wanjiru Kariuki has applied for 2 bed in Kilimani",
    );
    expect(r.text).toContain("Kilimani");
  });

  it("points at the applications page, not the dashboard root", () => {
    expect(applied().text).toContain("/dashboard/landlord/applications");
  });

  it("is addressed as a landlord notice IN BOTH PARTS, not a tenant one", () => {
    // Getting this wrong tells a landlord to speak to their landlord. The
    // first version of this test read only the text part, so a mutant that
    // swapped the HTML footer alone survived it — and HTML is what most
    // mail clients actually render.
    const r = applied();
    for (const part of [r.text, r.html]) {
      expect(part).toContain("turn these off under Settings");
      expect(part).not.toContain("speak to your landlord");
    }
  });

  it("escapes an applicant name containing markup", () => {
    const r = applied({ applicant: "<script>bad()</script>" });
    expect(r.html).not.toContain("<script>bad()");
    expect(r.html).toContain("&lt;script");
  });

  it("copes with a listing that has no area", () => {
    const r = applied({ area: "" });
    expect(r.text).toContain("has applied for 2 bed in Kilimani.");
    expect(r.text).not.toContain(", .");
  });
});

describe("the repair notice", () => {
  const requestId = "e3fd48a6-82dc-45ce-a2b6-334cee5163ec";
  const repair = (over: Partial<PlannedNotice> = {}) =>
    renderNotice(
      notice({
        kind: "maintenance_submitted",
        recipientKind: "landlord",
        subjectType: "maintenance_request",
        subjectId: requestId,
        data: {
          unit: "B14",
          building: "Acacia Court",
          category: "locks_security",
          urgency: "high",
          title: "Private report title",
          description: "Private report description",
          accessInstructions: "Private access instructions",
          tenant: "Private renter name",
        },
        ...over,
      }),
    );

  it("links to the saved repair and keeps report details within the dashboard", () => {
    const result = repair();
    const href = siteUrl(`/dashboard/landlord/maintenance/${requestId}`);
    expect(result.subject).toBe("New repair request");
    expect(result.text).toContain(href);
    expect(result.html).toContain(`href="${href}"`);
    expect(result.text).toContain("B14, Acacia Court");
    expect(result.text).toContain("Category: Locks & security");
    expect(result.text).toContain("Urgency: High");
    expect(result.html).toContain("Locks &amp; security");
    for (const part of [result.subject, result.text, result.html]) {
      expect(part).not.toContain("Private");
    }
  });

  it("escapes property names and retains a present building without a unit", () => {
    const result = repair({ data: { building: "Cedar <Court>" } });
    expect(result.text).toContain("at Cedar <Court>.");
    expect(result.html).toContain("at Cedar &lt;Court&gt;.");
  });

  it("uses the maintenance queue when an older notice has no request identifier", () => {
    const result = repair({ subjectId: null, data: {} });
    expect(result.text).toContain("at one of your properties.");
    expect(result.html).toContain(
      `href="${siteUrl("/dashboard/landlord/maintenance")}"`,
    );
  });
});
