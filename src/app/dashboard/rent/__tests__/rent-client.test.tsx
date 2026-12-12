import { render, screen, within, fireEvent } from "@testing-library/react";

// The component imports a "use server" module; loading it under jsdom pulls
// next/cache in and the suite cannot start. The action itself is exercised
// against the real database by the SQL suite and the browser run.
const submitRepairRequest = jest.fn(async (_input?: unknown) => ({
  success: true,
}));
jest.mock("../actions", () => ({
  submitRepairRequest: (input: unknown) => submitRepairRequest(input),
}));
jest.mock("../RentCheckout", () => ({
  RentCheckout: ({ initialPeriod }: { initialPeriod?: string }) => (
    <div>Rent checkout{initialPeriod ? ` for ${initialPeriod}` : ""}</div>
  ),
}));
import { RentClient } from "../RentClient";
import { tenancySummary } from "@/lib/tenant/summary";
import { buildStatement } from "@/lib/landlord/statement";

const TODAY = { year: 2026, month: 11, day: 20 };

const LEASE: Parameters<typeof tenancySummary>[0] = {
  id: "l1",
  unit_label: "A1",
  building_label: "Kilimani Heights",
  start_date: "2026-06-01",
  end_date: "2027-05-31",
  monthly_rent: 30000,
  rent_due_day: 5,
  grace_period_days: 5,
  deposit_amount: 60000,
  deposit_status: "held",
  deposit_refunded: 0,
};

type OkProps = Extract<
  React.ComponentProps<typeof RentClient>,
  { state: "ok" }
>;

// Typed against the real prop union rather than Record<string, unknown>: the
// first version spread `never` and jest was happy while tsc was not.
const ok = (over: Partial<OkProps> = {}) => {
  const props: OkProps = {
    state: "ok",
    leaseId: LEASE.id,
    tenantPhone: "+254712345678",
    unitNumber: "A1",
    buildingName: "Kilimani Heights",
    area: "Kilimani",
    accessInstructions: null,
    bedrooms: 2,
    bathrooms: 1,
    monthlyRent: 30000,
    rentDueDay: 5,
    gracePeriodDays: 5,
    leaseStart: "2026-06-01",
    leaseEnd: "2027-05-31",
    leaseStatus: "active",
    noticePeriodMonths: 2,
    leaseDocumentUrl: null,
    depositAmount: LEASE.deposit_amount,
    summary: tenancySummary(LEASE, [], TODAY),
    statement: buildStatement(LEASE, [], TODAY),
    payments: [],
    maintenance: [],
    today: "2026-11-20",
    ...over,
  };
  return render(<RentClient {...props} />);
};

describe("tenant record permissions", () => {
  beforeEach(() => submitRepairRequest.mockClear());

  it("gives an unlinked account the invite-code path", () => {
    render(<RentClient state="not-a-tenant" />);
    expect(
      screen.getByRole("link", { name: "Enter invite code" }),
    ).toHaveAttribute("href", "/dashboard/rent/claim");
  });

  it("lets a linked renter add another home without losing their active rent view", () => {
    ok();
    expect(
      screen.getByRole("link", { name: "Add another home" }),
    ).toHaveAttribute("href", "/dashboard/rent/claim");
    expect(screen.getByRole("tab", { name: "Pay" })).toBeVisible();
  });
  it("links to rent updates from My home before any bills exist", () => {
    render(<RentClient state="no-lease" />);
    expect(screen.getByRole("link", { name: "Rent updates" })).toHaveAttribute(
      "href",
      "/dashboard/rent/updates",
    );
  });

  it("opens security deposits for the selected lease from the pay and lease tabs", () => {
    ok();
    const href = `/dashboard/rent/deposits?lease=${LEASE.id}`;
    expect(
      screen.getByRole("link", { name: "Security deposit" }),
    ).toHaveAttribute("href", href);
    fireEvent.click(screen.getByRole("tab", { name: "Lease" }));
    expect(screen.getByRole("link", { name: /60,000/ })).toHaveAttribute(
      "href",
      href,
    );
  });

  it("offers the tax invoice history from the statement when records exist", () => {
    ok({ hasTaxInvoices: true });
    expect(
      screen.queryByRole("link", { name: "Tax invoices" }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "Statement" }));
    expect(screen.getByRole("link", { name: "Tax invoices" })).toHaveAttribute(
      "href",
      "/dashboard/rent/tax-invoices",
    );
  });

  it("links only confirmed payments with a verified receipt in payment history", () => {
    const payment = {
      id: "verified-payment",
      amount: 2500,
      type: "rent",
      status: "confirmed",
      date: "2026-11-05",
      receipt: "TST22ABCDE",
      receiptAttemptId: "a8818d34-78be-43b0-b8f6-a76fa528d122",
    };
    ok({
      payments: [
        payment,
        {
          ...payment,
          id: "pending-payment",
          status: "pending",
          receipt: "PENDING123",
        },
      ],
    });
    fireEvent.click(screen.getByRole("tab", { name: /Payments/ }));
    const links = screen.getAllByRole("link", {
      name: "View M-Pesa receipt TST22ABCDE",
    });
    for (const link of links) {
      expect(link).toHaveAttribute(
        "href",
        `/api/payments/rent/receipts/${payment.receiptAttemptId}`,
      );
    }
    expect(
      screen.queryByRole("link", { name: "View M-Pesa receipt PENDING123" }),
    ).not.toBeInTheDocument();
  });

  it("offers no way to record a payment", () => {
    ok({
      payments: [
        {
          id: "p1",
          amount: 30000,
          type: "rent",
          status: "confirmed",
          date: "2026-11-05",
          receipt: "SFG12ABC",
          method: "mpesa",
          period: "2026-11",
        },
      ],
    });
    fireEvent.click(screen.getByRole("tab", { name: /Payments/ }));
    // queryAllByRole, not getAllByRole: the tabs carry role="tab", so there
    // may legitimately be NO plain button on this panel, and getAllByRole
    // throws on an empty result rather than returning one.
    const buttons = screen
      .queryAllByRole("button")
      .map((b) => b.textContent ?? "");
    expect(buttons.some((b) => /add|record|mark.*paid|confirm/i.test(b))).toBe(
      false,
    );
    expect(
      screen.getByText(/keep your receipt and check its status in Pay/i),
    ).toBeInTheDocument();
  });

  it("offers no way to set a cost, an assignee or a status on a repair", () => {
    // A tenant reports a problem. Everything about handling it is the
    // landlord's, and the form must not even ask.
    ok();
    fireEvent.click(screen.getByRole("tab", { name: /Repairs/ }));
    fireEvent.click(screen.getByRole("button", { name: "Report a repair" }));
    const labels = Array.from(document.querySelectorAll("label")).map(
      (l) => l.textContent ?? "",
    );
    expect(labels.some((l) => /cost|assign|status|contractor/i.test(l))).toBe(
      false,
    );
  });

  it("sends only what the tenant typed, and no ids", async () => {
    ok();
    fireEvent.click(screen.getByRole("tab", { name: /Repairs/ }));
    fireEvent.click(screen.getByRole("button", { name: "Report a repair" }));
    fireEvent.change(screen.getByLabelText("What is wrong"), {
      target: { value: "Kitchen tap drips" },
    });
    fireEvent.change(screen.getByLabelText("Details"), {
      target: { value: "It drips all night and the sink stains." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(
      await screen.findByText(
        "Repair request sent. You can check its status here.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/They may also receive an email/),
    ).toBeInTheDocument();

    expect(submitRepairRequest).toHaveBeenCalledTimes(1);
    const sent = submitRepairRequest.mock.calls[0][0] as Record<
      string,
      unknown
    >;
    expect(sent).toMatchObject({
      category: "plumbing",
      urgency: "normal",
      title: "Kitchen tap drips",
    });
    // The three ids the database derives must never leave the browser.
    for (const forbidden of [
      "unitId",
      "unit_id",
      "landlordId",
      "landlord_id",
      "tenantId",
      "tenant_id",
      "status",
    ]) {
      expect(sent).not.toHaveProperty(forbidden);
    }
  });

  it("says photos are not supported rather than offering a dead control", () => {
    ok();
    fireEvent.click(screen.getByRole("tab", { name: /Repairs/ }));
    fireEvent.click(screen.getByRole("button", { name: "Report a repair" }));
    expect(screen.getByText(/No photos yet/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/photo/i)).toBeNull();
  });
});

describe("this month, at a glance", () => {
  it("keeps issued bills payable after move-out and opens the selected statement month", () => {
    const billId = "3f92bd4a-46e3-42d0-8646-3f31ac45ef98";
    const statement = buildStatement(LEASE, [], TODAY, 36, {
      startsOn: "2026-10-01",
      bills: [
        {
          id: billId,
          periodStart: "2026-10-01",
          dueOn: "2026-10-05",
          graceEndsOn: "2026-10-10",
          amount: 24000,
          currency: "KES",
        },
      ],
    });
    ok({
      leaseStatus: "expired",
      leaseEnd: "2026-10-31",
      issuedBilling: true,
      statement,
    });
    expect(screen.getByText("Rent checkout")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Payment plans" })).toHaveAttribute(
      "href",
      "/dashboard/rent/payment-plans",
    );
    fireEvent.click(screen.getByRole("tab", { name: "Statement" }));
    expect(screen.getByText("KES 24,000 still to pay")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Payment plans for Oct 2026" }),
    ).toHaveAttribute("href", `/dashboard/rent/payment-plans?bill=${billId}`);
    fireEvent.click(
      screen.getByRole("button", { name: "View bill for Oct 2026" }),
    );
    expect(screen.getByText("Rent checkout for 2026-10")).toBeInTheDocument();
  });

  it("surfaces a review link if an owned bill on another lease has a proposal", () => {
    ok({ hasPlanProposal: true });
    expect(
      screen.getByRole("link", { name: "Review payment plan" }),
    ).toHaveAttribute("href", "/dashboard/rent/payment-plans");
  });

  it("keeps payment history usable after a lease ends", () => {
    ok({ leaseStatus: "expired", leaseEnd: "2026-10-31" });
    expect(screen.queryByText("This month")).toBeNull();
    expect(
      screen.getByRole("heading", { name: "This lease has ended" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("Rent checkout")).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: "Payments" }));
    expect(
      screen.getByRole("heading", { name: "Payment history" }),
    ).toBeInTheDocument();
  });

  it.each([{ leaseStart: "2026-12-01" }, { leaseStatus: "pending_signature" }])(
    "does not show a prompt before the lease is live (%o)",
    (overrides) => {
      ok(overrides);
      expect(
        screen.getByRole("heading", { name: "Rent checkout isn’t open yet" }),
      ).toBeInTheDocument();
      expect(screen.queryByText("This month")).toBeNull();
      expect(screen.queryByText("Rent checkout")).toBeNull();
    },
  );

  it("describes a month with no rent charge without claiming a payment", () => {
    const rentFree = { ...LEASE, monthly_rent: 0 };
    ok({ monthlyRent: 0, summary: tenancySummary(rentFree, [], TODAY) });
    const tile = screen.getByText("This month").closest("div") as HTMLElement;
    expect(within(tile).getByText("No rent due")).toBeInTheDocument();
    expect(within(tile).queryByText("Paid")).toBeNull();
    expect(screen.queryByText("Rent checkout")).toBeNull();
  });

  it("shows the balance and how late it is", () => {
    // Due the 5th, grace 5 days, today the 20th, nothing paid.
    ok();
    // Scoped to the tile. "KES 30,000" is also the monthly rent, so an
    // unscoped query matches two elements and proves neither.
    const tile = screen.getByText("This month").closest("div") as HTMLElement;
    expect(within(tile).getByText("KES 30,000")).toBeInTheDocument();
    expect(within(tile).getByText("10 days late")).toBeInTheDocument();
  });

  it("shows Clear when the month is settled", () => {
    const paid = [
      {
        id: "p1",
        amount: 30000,
        payment_type: "rent",
        status: "confirmed",
        period_year: 2026,
        period_month: 11,
        payment_date: "2026-11-03",
        payment_method: "mpesa",
        reference_number: null,
        mpesa_receipt: null,
      },
    ];
    ok({
      summary: tenancySummary(LEASE, paid, TODAY),
      statement: buildStatement(LEASE, paid, TODAY),
    });
    const tile = screen.getByText("This month").closest("div") as HTMLElement;
    expect(within(tile).getByText("Clear")).toBeInTheDocument();
    expect(within(tile).getByText("Paid")).toBeInTheDocument();
  });

  it("warns when the lease is ending soon, with the notice period", () => {
    ok({
      leaseEnd: "2026-12-20",
      summary: tenancySummary({ ...LEASE, end_date: "2026-12-20" }, [], TODAY),
    });
    expect(screen.getByText(/Lease ends in 30 days/)).toBeInTheDocument();
    expect(screen.getByText(/Notice period 2 months/)).toBeInTheDocument();
  });

  it("does not warn about a lease that is not ending soon", () => {
    ok();
    expect(screen.queryByText(/Lease ends in/)).toBeNull();
  });
});

it("moves keyboard focus between the rent tabs and presents the selected panel", () => {
  ok();
  const pay = screen.getByRole("tab", { name: "Pay" });
  pay.focus();
  fireEvent.keyDown(pay, { key: "ArrowRight" });
  const statement = screen.getByRole("tab", { name: "Statement" });
  expect(statement).toHaveFocus();
  expect(screen.getByRole("tabpanel")).toHaveAccessibleName("Statement");
  fireEvent.keyDown(statement, { key: "End" });
  expect(screen.getByRole("tab", { name: "Repairs" })).toHaveFocus();
});

describe("the statement the tenant can read themselves", () => {
  const paid = [
    {
      id: "p1",
      amount: 30000,
      payment_type: "rent",
      status: "confirmed",
      period_year: 2026,
      period_month: 9,
      payment_date: "2026-09-03",
      payment_method: "mpesa",
      reference_number: null,
      mpesa_receipt: null,
    },
  ];

  it("starts where the records start, not where the lease started", () => {
    // The lease begins in June; the first recorded rent is September. The
    // tenant must not be shown a charge for months nobody has records for.
    ok({
      summary: tenancySummary(LEASE, paid, TODAY),
      statement: buildStatement(LEASE, paid, TODAY),
    });
    fireEvent.click(screen.getByRole("tab", { name: /Statement/ }));
    const panel = screen.getByRole("tabpanel");
    expect(within(panel).getByText(/Sep 2026 to Nov 2026/)).toBeInTheDocument();
    expect(within(panel).queryByText("Jun 2026")).toBeNull();
    expect(within(panel).queryByText("Jul 2026")).toBeNull();
  });

  it("shows money received that is not yet applied to a month", () => {
    const withLoose = [
      ...paid,
      {
        id: "p2",
        amount: 17500,
        payment_type: "rent",
        status: "confirmed",
        period_year: null,
        period_month: null,
        payment_date: "2026-11-24",
        payment_method: "mpesa",
        reference_number: null,
        mpesa_receipt: "SFG12ABCDE",
      },
    ];
    ok({
      summary: tenancySummary(LEASE, withLoose, TODAY),
      statement: buildStatement(LEASE, withLoose, TODAY),
    });
    fireEvent.click(screen.getByRole("tab", { name: /Statement/ }));
    expect(
      screen.getByText(/KES 17,500 received, not yet put against a month/),
    ).toBeInTheDocument();
    expect(screen.getByText(/SFG12ABCDE/)).toBeInTheDocument();
  });
});

describe("the lease tab", () => {
  it("lists the terms the tenant would otherwise have to ask for", () => {
    ok();
    fireEvent.click(screen.getByRole("tab", { name: /Lease/ }));
    const panel = screen.getByRole("tabpanel");
    for (const label of [
      "Due day",
      "Grace",
      "Notice",
      "Agreed deposit",
      "Agreement",
    ]) {
      expect(within(panel).getByText(label)).toBeInTheDocument();
    }
    expect(within(panel).getByText("Not uploaded")).toBeInTheDocument();
  });

  it("links the agreement when there is one", () => {
    ok({ leaseDocumentUrl: "https://example.test/lease.pdf" });
    fireEvent.click(screen.getByRole("tab", { name: /Lease/ }));
    const link = screen.getByRole("link", { name: /Open/ });
    expect(link).toHaveAttribute("href", "https://example.test/lease.pdf");
    // A document opened in a new tab must not hand it a window opener.
    expect(link).toHaveAttribute("rel", expect.stringContaining("noopener"));
  });
});

describe("empty states", () => {
  it("distinguishes an account with no tenancy from one with no lease", () => {
    const { unmount } = render(<RentClient state="not-a-tenant" />);
    expect(
      screen.getByRole("heading", { name: "Link your home" }),
    ).toBeVisible();
    unmount();
    render(<RentClient state="no-lease" />);
    expect(screen.getByText(/no lease to show yet/i)).toBeVisible();
  });
});

describe("repair updates", () => {
  const repair = {
    id: "d410c717-ef4b-44f4-8f8d-4dfd27dbeecb",
    title: "Kitchen tap leaking",
    category: "plumbing",
    status: "acknowledged",
    urgency: "normal",
    reportedAt: "2026-11-20T11:00:00Z",
    completedAt: null,
    scheduledDate: "2026-11-22",
    scheduledTimeSlot: "afternoon",
  };

  it("opens Repairs directly and shows the scheduled visit on the linked request", () => {
    ok({
      initialRepairs: true,
      highlightedRepairId: repair.id,
      maintenance: [repair],
    });
    expect(
      screen.getByRole("tab", { name: "Repairs", selected: true }),
    ).toBeVisible();
    expect(screen.queryByText("This month")).toBeNull();
    const request = screen.getByText(repair.title).closest("li")!;
    expect(request.id).toBe(`repair-${repair.id}`);
    expect(within(request).getByText("Acknowledged")).toBeVisible();
    expect(within(request).getByText("22 Nov 2026")).toHaveAttribute(
      "datetime",
      repair.scheduledDate,
    );
    expect(within(request).getByText(/afternoon/i)).toBeVisible();
  });

  it("shows a completed repair date in place of the historical visit", () => {
    ok({
      initialRepairs: true,
      maintenance: [
        {
          ...repair,
          status: "closed",
          completedAt: "2026-11-22T21:45:00Z",
        },
      ],
    });
    const request = screen.getByText(repair.title).closest("li")!;
    expect(within(request).getByText("Closed")).toBeVisible();
    expect(within(request).getByText("23 Nov 2026")).toBeVisible();
    expect(within(request).queryByText(/afternoon/i)).toBeNull();
  });

  it("distinguishes a failed repair read from an empty history", () => {
    ok({ initialRepairs: true, repairReadFailed: true });
    expect(screen.getByRole("alert")).toHaveTextContent(
      /couldn’t load all your repairs/i,
    );
    expect(screen.queryByText("No repair requests.")).toBeNull();
    expect(screen.getByRole("button", { name: "Try again" })).toBeVisible();
  });
});
