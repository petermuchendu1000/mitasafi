import { act, render, screen, within, fireEvent } from "@testing-library/react";
import { randomUUID } from "node:crypto";
import type { RepairInput, RepairResult } from "../actions";

// The component imports a "use server" module; loading it under jsdom pulls
// next/cache in and the suite cannot start. The action itself is exercised
// against the real database by the SQL suite and the browser run.
const repairId = "3d6a1688-c752-4ebe-8900-652b0ddf0286";
const ownLeaseId = "4e42e27f-fcd2-4d19-b9d2-2ed44cb2180b";
const secondLeaseId = "29bd2404-5e20-4934-a555-e1627609aeb9";
const submitRepairRequest = jest.fn<Promise<RepairResult>, [RepairInput]>();
jest.mock("../actions", () => ({
  submitRepairRequest: (input: RepairInput) => submitRepairRequest(input),
}));
type RespondToVisit =
  typeof import("../repair-visit-actions").respondToRepairVisit;
const respondToRepairVisit = jest.fn<
  ReturnType<RespondToVisit>,
  Parameters<RespondToVisit>
>();
jest.mock("../repair-visit-actions", () => ({
  respondToRepairVisit: (input: Parameters<RespondToVisit>[0]) =>
    respondToRepairVisit(input),
}));
type RespondToCompletion =
  typeof import("../repair-completion-actions").respondToRepairCompletion;
const respondToRepairCompletion = jest.fn<
  ReturnType<RespondToCompletion>,
  Parameters<RespondToCompletion>
>();
jest.mock("../repair-completion-actions", () => ({
  respondToRepairCompletion: (input: Parameters<RespondToCompletion>[0]) =>
    respondToRepairCompletion(input),
}));
const push = jest.fn();
const refresh = jest.fn();
jest.mock("next/navigation", () => ({
  useRouter: () => ({ push, refresh }),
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
  id: ownLeaseId,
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
const okProps = (over: Partial<OkProps> = {}): OkProps => ({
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
});

const ok = (over: Partial<OkProps> = {}) =>
  render(<RentClient {...okProps(over)} />);

it("links landlord messages only for the selected active home with access", () => {
  const { rerender } = ok({
    leaseId: secondLeaseId,
    leaseMessagesAvailable: true,
  });
  expect(
    screen.getByRole("link", { name: "Landlord messages" }),
  ).toHaveAttribute("href", `/dashboard/rent/messages/${secondLeaseId}`);

  rerender(
    <RentClient
      {...okProps({ leaseMessagesAvailable: true, leaseStatus: "terminated" })}
    />,
  );
  expect(screen.queryByRole("link", { name: "Landlord messages" })).toBeNull();

  rerender(<RentClient {...okProps({ leaseMessagesAvailable: false })} />);
  expect(screen.queryByRole("link", { name: "Landlord messages" })).toBeNull();
});

describe("My Home building notices", () => {
  it("opens notices for the selected active lease", () => {
    const { rerender } = ok({ buildingNoticesAvailable: true });
    expect(screen.getByRole("link", { name: "Building notices" })).toHaveAttribute(
      "href",
      `/dashboard/rent/building-notices/${ownLeaseId}`,
    );

    rerender(
      <RentClient
        {...okProps({
          leaseId: secondLeaseId,
          buildingNoticesAvailable: true,
        })}
      />,
    );
    expect(screen.getByRole("link", { name: "Building notices" })).toHaveAttribute(
      "href",
      `/dashboard/rent/building-notices/${secondLeaseId}`,
    );
  });

  it.each([
    { buildingNoticesAvailable: false },
    { buildingNoticesAvailable: true, leaseStart: "2026-12-01" },
    { buildingNoticesAvailable: true, leaseStatus: "terminated" },
  ])("omits notices when the selected lease has no current building access", (over) => {
    ok(over);
    expect(screen.queryByRole("link", { name: "Building notices" })).toBeNull();
  });
});

describe("My Home repair overview", () => {
  it("links each pending response to the exact repair within the selected home", () => {
    const { rerender } = ok({
      leaseId: secondLeaseId,
      awaitingRepairResponse: [
        {
          id: repairId,
          title: "Shower tap",
          kind: "visit",
          date: "2026-11-23",
          slot: "morning",
        },
        {
          id: "recent-fix",
          title: "Broken latch",
          kind: "completion",
          date: "2026-11-18",
        },
      ],
    });
    const overview = screen.getByRole("region", {
      name: "Repairs awaiting your response",
    });
    expect(
      within(overview).getByRole("link", {
        name: /Respond to visit for Shower tap/i,
      }),
    ).toHaveAttribute(
      "href",
      `/dashboard/rent?lease=${secondLeaseId}&tab=repairs&repair=${repairId}#repair-${repairId}`,
    );
    expect(
      within(overview).getByRole("link", {
        name: /Give repair feedback for Broken latch/i,
      }),
    ).toHaveAttribute(
      "href",
      `/dashboard/rent?lease=${secondLeaseId}&tab=repairs&repair=recent-fix#repair-recent-fix`,
    );
    expect(within(overview).getByText("23 Nov 2026")).toBeVisible();

    rerender(<RentClient {...okProps({ leaseId: secondLeaseId })} />);
    expect(overview).not.toBeInTheDocument();
  });

  it("focuses the linked repair and exposes native, expandable report details and history paging", () => {
    const historyHref = `/dashboard/rent?lease=${ownLeaseId}&tab=repairs&repairPage=1#repair-history-heading`;
    ok({
      initialRepairs: true,
      highlightedRepairId: repairId,
      repairHistory: { page: 0, nextHref: historyHref },
      maintenance: [
        {
          id: repairId,
          title: "Shower tap",
          description:
            "Water drips from the shower tap after closing the valve.",
          category: "plumbing",
          status: "open",
          urgency: "normal",
          reportedAt: "2026-11-18T15:00:00Z",
          completedAt: null,
          scheduledDate: null,
          scheduledTimeSlot: null,
        },
      ],
    });
    const repair = screen.getByText("Shower tap").closest("li");
    expect(repair).toHaveFocus();
    const summary = screen.getByText("Reported details");
    const details = summary.closest("details");
    expect(details).not.toHaveAttribute("open");
    fireEvent.click(summary);
    expect(details).toHaveAttribute("open");
    expect(screen.getByText(/Water drips from the shower tap/)).toBeVisible();
    expect(
      within(
        screen.getByRole("navigation", { name: "Repair history pages" }),
      ).getByRole("link", { name: "Older repairs" }),
    ).toHaveAttribute("href", historyHref);
  });

  it("distinguishes homes with identical unit labels and offers missing-lease recovery", () => {
    const { rerender } = ok({
      leaseOptions: [
        {
          id: ownLeaseId,
          unitNumber: "A1",
          buildingLabel: "Kilimani Heights",
          startsOn: "2026-06-01",
        },
        {
          id: secondLeaseId,
          unitNumber: "A1",
          buildingLabel: "Home Park · Lavington",
          startsOn: "2026-06-01",
        },
      ],
    });
    expect(
      screen.getByRole("option", { name: /Unit A1 · Kilimani Heights ·/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("option", { name: /Unit A1 · Home Park · Lavington ·/ }),
    ).toBeInTheDocument();

    rerender(<RentClient state="lease-unavailable" />);
    expect(
      screen.getByRole("heading", { name: "This lease is unavailable" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Choose a home" })).toHaveAttribute(
      "href",
      "/dashboard/rent",
    );
    expect(screen.queryByRole("tab", { name: "Pay" })).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Report a repair" }),
    ).not.toBeInTheDocument();
  });

  it("offers the published phone in the lease and the emergency repair instructions", () => {
    ok({ residentContact: { name: "Property desk", phone: "+254711111111" } });
    fireEvent.click(screen.getByRole("tab", { name: "Lease" }));
    const contact = screen.getByRole("region", { name: "Landlord contact" });
    expect(within(contact).getByText("Property desk")).toBeVisible();
    expect(
      within(contact).getByRole("link", { name: "Call +254711111111" }),
    ).toHaveAttribute("href", "tel:+254711111111");
    fireEvent.click(screen.getByRole("tab", { name: "Repairs" }));
    fireEvent.click(screen.getByRole("button", { name: "Report a repair" }));
    expect(
      screen.getByRole("link", { name: "call Property desk at +254711111111" }),
    ).toHaveAttribute("href", "tel:+254711111111");
  });
});

describe("tenant record permissions", () => {
  const originalRandomUUID = Object.getOwnPropertyDescriptor(
    crypto,
    "randomUUID",
  );
  beforeAll(() => {
    Object.defineProperty(crypto, "randomUUID", {
      configurable: true,
      value: randomUUID,
    });
  });
  afterAll(() => {
    if (originalRandomUUID)
      Object.defineProperty(crypto, "randomUUID", originalRandomUUID);
    else Reflect.deleteProperty(crypto, "randomUUID");
  });
  beforeEach(() => {
    submitRepairRequest.mockReset().mockResolvedValue({
      success: true,
      requestId: repairId,
      replayed: false,
    });
    push.mockClear();
    refresh.mockClear();
  });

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

  function fillRepair() {
    fireEvent.click(screen.getByRole("tab", { name: /Repairs/ }));
    fireEvent.click(screen.getByRole("button", { name: "Report a repair" }));
    fireEvent.change(screen.getByLabelText("What is wrong"), {
      target: { value: "Kitchen tap drips" },
    });
    fireEvent.change(screen.getByLabelText("Details"), {
      target: { value: "It drips all night and the sink stains." },
    });
  }

  it("sends the chosen active lease and returns a link to that repair", async () => {
    ok({
      leaseId: secondLeaseId,
      primaryLease: false,
      unitNumber: "A12",
      buildingName: "Acacia Court",
    });
    fillRepair();
    expect(screen.getByText("For Unit A12 · Acacia Court")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Send request" }));
    expect(await screen.findByText("Repair request sent.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "View repair" })).toHaveAttribute(
      "href",
      `/dashboard/rent?lease=${secondLeaseId}&tab=repairs&repair=${repairId}#repair-${repairId}`,
    );
    expect(refresh).toHaveBeenCalledTimes(1);

    expect(submitRepairRequest).toHaveBeenCalledTimes(1);
    const sent = submitRepairRequest.mock.calls[0][0];
    expect(sent).toMatchObject({
      leaseId: secondLeaseId,
      submissionId: expect.stringMatching(/^[0-9a-f-]{36}$/),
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

  it.each([
    { leaseStatus: "pending_signature" },
    { leaseStart: "2026-12-01" },
    { leaseEnd: "2026-11-19" },
    { repairReportingAllowed: false },
  ])(
    "keeps repair history visible when reporting is unavailable %j",
    (over) => {
      ok({ ...over, initialRepairs: true });
      expect(
        screen.queryByRole("button", { name: "Report a repair" }),
      ).toBeNull();
      expect(
        screen.getByText(
          "Contact your landlord to report a new repair for this home.",
        ),
      ).toBeVisible();
      expect(screen.getByText("No repair requests.")).toBeVisible();
    },
  );

  it("keeps the requested repairs tab when choosing another lease", () => {
    ok({
      initialRepairs: true,
      leaseOptions: [
        { id: ownLeaseId, unitNumber: "A1", startsOn: "2026-06-01" },
        { id: secondLeaseId, unitNumber: "A12", startsOn: "2026-07-01" },
      ],
    });
    fireEvent.change(screen.getByRole("combobox", { name: "Lease" }), {
      target: { value: secondLeaseId },
    });
    expect(push).toHaveBeenCalledWith(
      `/dashboard/rent?lease=${secondLeaseId}&tab=repairs`,
    );
  });

  it("keeps the draft and request identity after a reply is lost", async () => {
    submitRepairRequest
      .mockRejectedValueOnce(new Error("simulated connection loss"))
      .mockResolvedValueOnce({
        success: true,
        requestId: repairId,
        replayed: true,
      });
    ok();
    fillRepair();
    fireEvent.click(screen.getByRole("button", { name: "Send request" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "We couldn’t confirm your request.",
    );
    expect(screen.getByLabelText("What is wrong")).toHaveValue(
      "Kitchen tap drips",
    );
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(
      await screen.findByText("Repair request already sent."),
    ).toBeVisible();
    expect(submitRepairRequest.mock.calls[1][0]).toEqual(
      submitRepairRequest.mock.calls[0][0],
    );
  });

  it("requires a separate request to send a conflicting draft with a new identity", async () => {
    submitRepairRequest.mockResolvedValueOnce({
      success: false,
      reason: "conflict",
      error: "An earlier version of this request has already been sent.",
    });
    ok();
    fillRepair();
    fireEvent.click(screen.getByRole("button", { name: "Send request" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /earlier version/i,
    );
    expect(screen.getByLabelText("What is wrong")).toHaveValue(
      "Kitchen tap drips",
    );
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "Start a separate request" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Send request" }));
    expect(await screen.findByText("Repair request sent.")).toBeVisible();
    expect(submitRepairRequest.mock.calls[1][0].submissionId).not.toBe(
      submitRepairRequest.mock.calls[0][0].submissionId,
    );
  });

  it("blocks duplicate submits while a request is pending", async () => {
    let finish!: (result: RepairResult) => void;
    submitRepairRequest.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    ok();
    fillRepair();
    const form = screen.getByRole("form", { name: "Report a repair" });
    act(() => {
      fireEvent.submit(form);
      fireEvent.submit(form);
    });
    expect(submitRepairRequest).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Close" })).toBeDisabled();
    expect(screen.getByLabelText("Details")).toBeDisabled();
    await act(async () =>
      finish({ success: true, requestId: repairId, replayed: false }),
    );
    expect(screen.getByRole("link", { name: "View repair" })).toHaveFocus();
  });

  it("keeps Repairs available without billing and offers a reload", () => {
    ok({ repairOnly: true });
    expect(screen.getAllByRole("tab")).toHaveLength(1);
    expect(screen.getByRole("tab", { name: "Repairs" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.queryByRole("region", { name: "Rent this month" })).toBeNull();
    expect(
      screen.getByRole("button", { name: "Report a repair" }),
    ).toBeVisible();
    fireEvent.click(
      screen.getByRole("button", { name: "Reload rent details" }),
    );
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("offers only repair history for an ended lease when billing is unavailable", () => {
    ok({ repairOnly: true, leaseStatus: "expired" });
    expect(
      screen.getByText(
        "Rent details couldn’t load. You can still track repairs.",
      ),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Report a repair" }),
    ).toBeNull();
  });

  it("keeps an open repair draft on screen when billing data recovers", () => {
    const view = ok();
    view.rerender(<RentClient {...okProps({ repairOnly: true })} />);
    fireEvent.click(screen.getByRole("button", { name: "Report a repair" }));
    fireEvent.change(screen.getByRole("textbox", { name: "What is wrong" }), {
      target: { value: "Broken tap" },
    });
    view.rerender(<RentClient {...okProps()} />);
    expect(
      screen.getByRole("tab", { name: "Repairs", selected: true }),
    ).toBeVisible();
    expect(screen.getByRole("textbox", { name: "What is wrong" })).toHaveValue(
      "Broken tap",
    );
  });

  it("keeps the contact guidance available without an attachment control", () => {
    ok();
    fireEvent.click(screen.getByRole("tab", { name: /Repairs/ }));
    fireEvent.click(screen.getByRole("button", { name: "Report a repair" }));
    expect(
      screen.getByText(/For an emergency, call your landlord too/i),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText(/photo/i)).toBeNull();
  });

  it("offers a separate photo panel only on a saved lease-specific repair", () => {
    const saved = {
      id: "9e220000-2100-4601-8d2a-000000000010",
      title: "Leaking drain",
      category: "plumbing",
      status: "open",
      urgency: "normal",
      reportedAt: "2026-11-18",
      scheduledDate: null,
      scheduledTimeSlot: null,
      completedAt: null,
      supportsPhotos: true,
    };
    ok({
      initialRepairs: true,
      maintenance: [
        saved,
        {
          ...saved,
          id: "legacy-repair",
          title: "Earlier repair",
          supportsPhotos: false,
        },
      ],
    });
    const currentCard = screen.getByText(saved.title).closest("li")!;
    const historicCard = screen.getByText("Earlier repair").closest("li")!;
    expect(
      within(currentCard).getByRole("button", { name: "Repair photos" }),
    ).toHaveAttribute("aria-expanded", "false");
    expect(
      within(historicCard).queryByRole("button", { name: "Repair photos" }),
    ).toBeNull();
    expect(
      screen.getByRole("button", { name: "Report a repair" }),
    ).toBeEnabled();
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
    expect(screen.queryByRole("region", { name: "Rent this month" })).toBeNull();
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
      expect(screen.queryByRole("region", { name: "Rent this month" })).toBeNull();
      expect(screen.queryByText("Rent checkout")).toBeNull();
    },
  );

  it("describes a month with no rent charge without claiming a payment", () => {
    const rentFree = { ...LEASE, monthly_rent: 0 };
    ok({ monthlyRent: 0, summary: tenancySummary(rentFree, [], TODAY) });
    const tile = screen.getByRole("region", { name: "Rent this month" });
    expect(within(tile).getByText("No rent due")).toBeInTheDocument();
    expect(within(tile).queryByText("Paid")).toBeNull();
    expect(screen.queryByText("Rent checkout")).toBeNull();
  });

  it("shows the balance and how late it is", () => {
    // Due the 5th, grace 5 days, today the 20th, nothing paid.
    ok();
    // Scoped to the tile. "KES 30,000" is also the monthly rent, so an
    // unscoped query matches two elements and proves neither.
    const tile = screen.getByRole("region", { name: "Rent this month" });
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
    const tile = screen.getByRole("region", { name: "Rent this month" });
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
  const visitVersion = "c55dd35d-1eba-4363-b655-3eb2511a0569";
  const completionVersion = "6d7f34b6-ecf5-44fc-978a-29389579c253";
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
  const scheduledRepair = {
    ...repair,
    visit: { version: visitVersion, response: null },
  };
  const completedRepair = {
    ...scheduledRepair,
    status: "completed",
    completedAt: "2026-11-19T21:30:00Z",
    completion: { version: completionVersion, response: null },
  };

  beforeEach(() => {
    respondToRepairVisit.mockReset();
    respondToRepairCompletion.mockReset();
    refresh.mockClear();
  });

  it("opens Repairs directly and shows the scheduled visit on the linked request", () => {
    ok({
      initialRepairs: true,
      highlightedRepairId: repair.id,
      maintenance: [repair],
    });
    expect(
      screen.getByRole("tab", { name: "Repairs", selected: true }),
    ).toBeVisible();
    expect(screen.queryByRole("region", { name: "Rent this month" })).toBeNull();
    const request = screen.getByText(repair.title).closest("li")!;
    expect(request.id).toBe(`repair-${repair.id}`);
    expect(within(request).getByText("Acknowledged")).toBeVisible();
    expect(within(request).getByText("22 Nov 2026")).toHaveAttribute(
      "datetime",
      repair.scheduledDate,
    );
    expect(within(request).getByText(/afternoon/i)).toBeVisible();
    expect(
      within(request).queryByRole("button", { name: "Confirm visit" }),
    ).toBeNull();
  });

  it("confirms the exact visit and lets the renter request another time", async () => {
    respondToRepairVisit
      .mockResolvedValueOnce({ success: true, response: "confirmed" })
      .mockResolvedValueOnce({ success: true, response: "change_requested" });
    ok({
      initialRepairs: true,
      highlightedRepairId: repair.id,
      maintenance: [scheduledRepair],
    });
    const visit = screen.getByRole("region", { name: "Repair visit" });
    const confirm = within(visit).getByRole("button", {
      name: "Confirm visit",
    });
    expect(confirm).toHaveAccessibleDescription(
      "Entry permission is separate.",
    );
    fireEvent.click(confirm);
    const confirmed = await within(visit).findByText("Visit confirmed");
    expect(confirmed).toHaveFocus();
    expect(respondToRepairVisit).toHaveBeenNthCalledWith(1, {
      requestId: repair.id,
      leaseId: ownLeaseId,
      visitVersion,
      response: "confirmed",
    });
    expect(
      within(visit).queryByRole("button", { name: "Confirm visit" }),
    ).toBeNull();

    fireEvent.click(
      within(visit).getByRole("button", { name: "Request another time" }),
    );
    expect(
      await within(visit).findByText("Another time requested"),
    ).toHaveFocus();
    expect(respondToRepairVisit).toHaveBeenNthCalledWith(2, {
      requestId: repair.id,
      leaseId: ownLeaseId,
      visitVersion,
      response: "change_requested",
    });
    expect(within(visit).getByText("22 Nov 2026")).toBeVisible();
    expect(within(visit).getByText(/visit stays scheduled/i)).toBeVisible();
    expect(within(visit).queryByRole("button")).toBeNull();
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it("lets the renter confirm the day when a time window is still to be arranged", async () => {
    respondToRepairVisit.mockResolvedValueOnce({
      success: true,
      response: "confirmed",
    });
    ok({
      initialRepairs: true,
      maintenance: [{ ...scheduledRepair, scheduledTimeSlot: null }],
    });
    const visit = screen.getByRole("region", { name: "Repair visit" });
    expect(within(visit).getByText("Time to be arranged.")).toBeVisible();
    fireEvent.click(
      within(visit).getByRole("button", { name: "Confirm date" }),
    );
    expect(await within(visit).findByText("Date confirmed")).toBeVisible();
    expect(within(visit).getByText("Time to be arranged.")).toBeVisible();
  });

  it("blocks duplicate clicks during the response and retries after a connection loss", async () => {
    let reject!: (error: Error) => void;
    respondToRepairVisit
      .mockReturnValueOnce(
        new Promise((_, fail) => {
          reject = fail;
        }),
      )
      .mockResolvedValueOnce({ success: true, response: "confirmed" });
    ok({ initialRepairs: true, maintenance: [scheduledRepair] });
    const visit = screen.getByRole("region", { name: "Repair visit" });
    const confirm = within(visit).getByRole("button", {
      name: "Confirm visit",
    });
    fireEvent.click(confirm);
    expect(visit).toHaveAttribute("aria-busy", "true");
    expect(confirm).toBeDisabled();
    expect(
      within(visit).getByRole("button", { name: "Request another time" }),
    ).toBeDisabled();
    fireEvent.click(confirm);
    expect(respondToRepairVisit).toHaveBeenCalledTimes(1);

    await act(async () => reject(new Error("Connection lost")));
    expect(within(visit).getByRole("alert")).toHaveTextContent("Try again.");
    expect(confirm).toBeEnabled();
    fireEvent.click(confirm);
    expect(await within(visit).findByText("Visit confirmed")).toBeVisible();
    expect(respondToRepairVisit.mock.calls[1]).toEqual(
      respondToRepairVisit.mock.calls[0],
    );
  });

  it("reloads a stale visit and clears old response controls when a new visit arrives", async () => {
    respondToRepairVisit.mockResolvedValueOnce({
      success: false,
      reason: "changed",
      error: "The repair visit changed. Reload to see the latest details.",
    });
    const options = { initialRepairs: true, maintenance: [scheduledRepair] };
    const { rerender } = ok(options);
    const visit = screen.getByRole("region", { name: "Repair visit" });
    fireEvent.click(
      within(visit).getByRole("button", { name: "Confirm visit" }),
    );
    const reload = await within(visit).findByRole("button", {
      name: "Reload visit",
    });
    expect(reload).toHaveFocus();
    expect(
      within(visit).queryByRole("button", { name: "Confirm visit" }),
    ).toBeNull();
    fireEvent.click(reload);
    expect(refresh).toHaveBeenCalledTimes(1);

    rerender(
      <RentClient
        {...okProps({
          ...options,
          maintenance: [
            {
              ...scheduledRepair,
              scheduledDate: "2026-11-24",
              visit: {
                version: "658fbacf-db7e-4b68-a627-aaf0caec8802",
                response: null,
              },
            },
          ],
        })}
      />,
    );
    expect(screen.getByText("24 Nov 2026")).toBeVisible();
    expect(screen.getByRole("button", { name: "Confirm visit" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Reload visit" })).toBeNull();
  });

  it("keeps an acknowledged response through a progress update and resets it for a new window", async () => {
    respondToRepairVisit.mockResolvedValueOnce({
      success: true,
      response: "confirmed",
    });
    const { rerender } = ok({
      initialRepairs: true,
      maintenance: [scheduledRepair],
    });
    fireEvent.click(screen.getByRole("button", { name: "Confirm visit" }));
    expect(await screen.findByText("Visit confirmed")).toBeVisible();

    const reread = (visit: OkProps["maintenance"][number]) =>
      rerender(
        <RentClient
          {...okProps({ initialRepairs: true, maintenance: [visit] })}
        />,
      );
    reread({ ...scheduledRepair, status: "in_progress" });
    expect(screen.getByText("Visit confirmed")).toBeVisible();

    reread({
      ...scheduledRepair,
      status: "in_progress",
      scheduledTimeSlot: "morning",
      visit: {
        version: "658fbacf-db7e-4b68-a627-aaf0caec8802",
        response: null,
      },
    });
    expect(screen.getByText(/morning/i)).toBeVisible();
    expect(screen.queryByText("Visit confirmed")).toBeNull();
    expect(screen.getByRole("button", { name: "Confirm visit" })).toBeEnabled();
  });

  it.each([
    ["past visit", { today: "2026-11-23" }],
    ["visit beyond the lease", { leaseEnd: "2026-11-21" }],
    ["ended lease", { leaseStatus: "terminated" }],
    ["wrong lease route", { repairReportingAllowed: false }],
  ] satisfies [string, Partial<OkProps>][])(
    "keeps a %s read-only",
    (_label, override) => {
      ok({
        initialRepairs: true,
        maintenance: [
          {
            ...scheduledRepair,
            visit: { version: visitVersion, response: "confirmed" },
          },
        ],
        ...override,
      });
      const visit = screen.getByRole("region", { name: "Repair visit" });
      expect(within(visit).getByText("Visit confirmed")).toBeVisible();
      expect(within(visit).queryByRole("button")).toBeNull();
    },
  );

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

  it("closes the exact completion only after the renter confirms the consequence", async () => {
    respondToRepairCompletion.mockResolvedValueOnce({
      success: true,
      response: "fixed",
    });
    const options = { initialRepairs: true, leaseStart: "2026-11-20" };
    const { rerender } = ok({ ...options, maintenance: [completedRepair] });
    const outcome = screen.getByRole("region", {
      name: "Is the repair fixed?",
    });
    const choose = within(outcome).getByRole("button", {
      name: "Yes, it’s fixed",
    });
    fireEvent.click(choose);
    const close = within(outcome).getByRole("button", { name: "Close repair" });
    expect(close).toHaveFocus();
    expect(close).toHaveAccessibleDescription(
      "This closes the repair and notifies your landlord.",
    );
    expect(respondToRepairCompletion).not.toHaveBeenCalled();

    fireEvent.click(within(outcome).getByRole("button", { name: "Cancel" }));
    expect(
      within(outcome).getByRole("button", { name: "Yes, it’s fixed" }),
    ).toHaveFocus();
    fireEvent.click(
      within(outcome).getByRole("button", { name: "Yes, it’s fixed" }),
    );
    fireEvent.click(
      within(outcome).getByRole("button", { name: "Close repair" }),
    );
    expect(await within(outcome).findByText("Confirmed fixed")).toHaveFocus();
    expect(respondToRepairCompletion).toHaveBeenCalledWith({
      requestId: repair.id,
      leaseId: ownLeaseId,
      completionVersion,
      response: "fixed",
    });
    expect(refresh).toHaveBeenCalledTimes(1);

    rerender(
      <RentClient
        {...okProps({
          ...options,
          maintenance: [
            {
              ...completedRepair,
              status: "closed",
              completion: { version: completionVersion, response: "fixed" },
            },
          ],
        })}
      />,
    );
    const request = screen.getByText(repair.title).closest("li")!;
    expect(within(request).getByText("Closed")).toBeVisible();
    expect(within(request).getByText("20 Nov 2026")).toBeVisible();
    expect(within(outcome).queryByRole("button")).toBeNull();
  });

  it("reopens the request, retains the result during follow-up and resets for the next completion", async () => {
    respondToRepairCompletion.mockResolvedValueOnce({
      success: true,
      response: "needs_attention",
    });
    const options = { initialRepairs: true };
    const { rerender } = ok({
      ...options,
      maintenance: [{ ...completedRepair, status: "closed" }],
    });
    fireEvent.click(screen.getByRole("button", { name: "Yes, it’s fixed" }));
    expect(
      screen.getByRole("button", { name: "Confirm it’s fixed" }),
    ).toHaveAccessibleDescription(
      "This confirms the repair is fixed and notifies your landlord.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Still needs attention" }),
    );
    const reopen = screen.getByRole("button", { name: "Reopen repair" });
    expect(reopen).toHaveAccessibleDescription(
      "This reopens the repair and notifies your landlord.",
    );
    fireEvent.click(reopen);
    expect(await screen.findByText("Reopened for follow-up")).toHaveFocus();
    expect(respondToRepairCompletion).toHaveBeenCalledWith({
      requestId: repair.id,
      leaseId: ownLeaseId,
      completionVersion,
      response: "needs_attention",
    });
    rerender(
      <RentClient
        {...okProps({
          ...options,
          maintenance: [
            {
              ...completedRepair,
              status: "in_progress",
              completedAt: null,
              scheduledDate: null,
              completion: {
                version: completionVersion,
                response: "needs_attention",
              },
            },
          ],
        })}
      />,
    );
    expect(screen.getByText("Reopened for follow-up")).toBeVisible();
    expect(screen.queryByRole("region", { name: "Repair visit" })).toBeNull();
    rerender(
      <RentClient
        {...okProps({
          ...options,
          maintenance: [
            {
              ...completedRepair,
              completion: {
                version: "435a950c-093a-4e4a-ad6e-be9792d8b563",
                response: null,
              },
            },
          ],
        })}
      />,
    );
    expect(
      screen.getByRole("button", { name: "Still needs attention" }),
    ).toBeVisible();
    expect(screen.queryByText("Reopened for follow-up")).toBeNull();
  });

  it("keeps a network retry on the exact completion and offers reload for a stale round", async () => {
    let reject!: (error: Error) => void;
    respondToRepairCompletion
      .mockReturnValueOnce(
        new Promise((_, fail) => {
          reject = fail;
        }),
      )
      .mockResolvedValueOnce({
        success: false,
        reason: "changed",
        error: "Reload this repair.",
      });
    ok({ initialRepairs: true, maintenance: [completedRepair] });
    const outcome = screen.getByRole("region", {
      name: "Is the repair fixed?",
    });
    fireEvent.click(
      within(outcome).getByRole("button", { name: "Still needs attention" }),
    );
    const reopen = within(outcome).getByRole("button", {
      name: "Reopen repair",
    });
    fireEvent.click(reopen);
    expect(outcome).toHaveAttribute("aria-busy", "true");
    expect(reopen).toBeDisabled();
    fireEvent.click(reopen);
    expect(respondToRepairCompletion).toHaveBeenCalledTimes(1);

    await act(async () => reject(new Error("Connection lost")));
    expect(within(outcome).getByRole("alert")).toHaveTextContent("Try again.");
    fireEvent.click(reopen);
    const reload = await within(outcome).findByRole("button", {
      name: "Reload repair",
    });
    expect(reload).toHaveFocus();
    expect(
      within(outcome).queryByRole("button", { name: "Reopen repair" }),
    ).toBeNull();
    expect(respondToRepairCompletion.mock.calls[1]).toEqual(
      respondToRepairCompletion.mock.calls[0],
    );
    fireEvent.click(reload);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["ended lease", { leaseStatus: "terminated" }, completedRepair],
    ["wrong lease route", { repairReportingAllowed: false }, completedRepair],
    ["legacy repair", {}, { ...completedRepair, completion: undefined }],
    ["missing completion date", {}, { ...completedRepair, completedAt: null }],
    [
      "before the lease",
      {},
      { ...completedRepair, completedAt: "2026-05-01T12:00:00Z" },
    ],
    [
      "future Nairobi day",
      {},
      { ...completedRepair, completedAt: "2026-11-20T21:30:00Z" },
    ],
  ] satisfies [string, Partial<OkProps>, OkProps["maintenance"][number]][])(
    "keeps a %s read-only",
    (_label, override, request) => {
      ok({ initialRepairs: true, maintenance: [request], ...override });
      expect(screen.getByText(request.title!)).toBeVisible();
      expect(
        screen.queryByRole("button", { name: "Yes, it’s fixed" }),
      ).toBeNull();
      expect(
        screen.queryByRole("button", { name: "Still needs attention" }),
      ).toBeNull();
    },
  );

  it("shows a recorded repair outcome without identifying who responded", () => {
    ok({
      initialRepairs: true,
      leaseStatus: "terminated",
      maintenance: [
        {
          ...completedRepair,
          status: "closed",
          completion: { version: completionVersion, response: "fixed" },
        },
      ],
    });
    const outcome = screen.getByRole("region", { name: "Repair outcome" });
    expect(within(outcome).getByText("Confirmed fixed")).toBeVisible();
    expect(within(outcome).queryByRole("button")).toBeNull();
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
