/**
 * A settings page is where privilege escalation gets added by accident.
 *
 * The database already refuses the dangerous writes — `is_verified` is a
 * generated column (428C9 for everyone), `verification_level` is 42501 for
 * client roles, and `primary_role` is overwritten by a trigger. None of that
 * stops a form from RENDERING a control that appears to change them and
 * silently does nothing, which is its own kind of lie.
 *
 * These pin the absence of those controls.
 */

import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ComponentProps } from "react";
import { SettingsClient, type SettingsProfile } from "../SettingsClient";
import { saveLandlordSettings, updateLandlordNotifications } from "../actions";

jest.mock("../actions", () => ({
  updateLandlordProfile: jest.fn(async () => ({ success: true })),
  updateLandlordNotifications: jest.fn(async () => ({ success: true })),
  requestLandlordAccountDeletion: jest.fn(async () => ({ success: true })),
  saveLandlordSettings: jest.fn(async () => ({ success: true })),
  saveLateFeeRule: jest.fn(async () => ({ success: true })),
  savePayoutMethod: jest.fn(async () => ({ success: true })),
  deletePayoutMethod: jest.fn(async () => ({ success: true })),
  deleteLateFeeRule: jest.fn(async () => ({ success: true })),
  saveStaffMember: jest.fn(async () => ({ success: true })),
  setStaffStatus: jest.fn(async () => ({ success: true })),
  removeStaffMember: jest.fn(async () => ({ success: true })),
}));

// Typed explicitly: inferred from the literal, the null fields narrow to
// `null` and every override in a test becomes a type error.
const profile: SettingsProfile = {
  fullName: "Asha Mwangi",
  email: "landlord.e2e@mitasafi.test",
  phone: "",
  role: "landlord",
  isVerified: false,
  verificationLevel: null,
  memberSince: "2026-11-23T00:00:00Z",
  closureRequest: { requested: false, requestedAt: null },
};

const preferences = {
  email_notifications: true,
  sms_notifications: true,
  push_notifications: true,
};

function open(
  over: Partial<SettingsProfile> = {},
  settings: Record<string, unknown> | null = null,
  reads: Partial<
    Pick<
      ComponentProps<typeof SettingsClient>,
      | "channels"
      | "lateFeeRules"
      | "payoutDestinations"
      | "settingsMissing"
      | "sampleUnit"
      | "overdueSummaryStatus"
    >
  > = {},
) {
  return render(
    <SettingsClient
      profile={{ ...profile, ...over }}
      channels={preferences}
      settings={settings}
      lateFeeRules={[]}
      buildings={[]}
      payoutDestinations={[]}
      sampleUnit={"A1"}
      settingsMissing={false}
      overdueSummaryStatus="available"
      {...reads}
    />,
  );
}

beforeEach(() => jest.clearAllMocks());

it("offers exactly two editable text fields on General: name and contact phone", () => {
  const { container } = open();
  const editable = Array.from(
    container.querySelectorAll(
      'input[type="text"], input:not([type]), textarea, select',
    ),
  ).map((c) => (c as HTMLInputElement).labels?.[0]?.textContent);
  expect(editable).toEqual(["Name", "Contact phone"]);
});

it("renders no control for the sign-in email", () => {
  open();
  // The address is shown as a fact...
  expect(screen.getByText("landlord.e2e@mitasafi.test")).toBeInTheDocument();
  // ...and there is no text field for it. Scoped to inputs on purpose: the
  // first version of this matched the "Email" NOTIFICATION switch, which is a
  // legitimate control and nothing to do with the sign-in address.
  const emailInput = screen
    .queryAllByLabelText(/email/i)
    .filter((el) => el.tagName === "INPUT" || el.tagName === "TEXTAREA");
  expect(emailInput).toHaveLength(0);
  expect(screen.getByText("Account email")).toBeInTheDocument();
});

it("renders no control for role or verification", () => {
  open({ verificationLevel: "id" });
  expect(screen.getByText("ID verified")).toBeInTheDocument();
  expect(screen.queryByLabelText(/account type|role|verification/i)).toBeNull();

  const buttonNames = screen
    .getAllByRole("button")
    .map((b) => b.textContent ?? "");
  for (const name of buttonNames) {
    expect(name).not.toMatch(/verify|upgrade|become|switch to|make me/i);
  }
});

it("describes the contact phone without assuming the sign-in method", () => {
  open();
  expect(
    screen.getByRole("textbox", { name: "Contact phone" }),
  ).toHaveAccessibleDescription("Tenants can use this number to reach you.");
});

it("does not offer to delete anything outright", () => {
  open();
  const names = screen.getAllByRole("button").map((b) => b.textContent ?? "");
  // The control asks; it does not claim to delete.
  expect(names.some((n) => /Ask to close my account/.test(n))).toBe(true);
  expect(names.some((n) => /^Delete (my )?account$/i.test(n.trim()))).toBe(
    false,
  );
});

it("reports an existing request instead of letting it be sent twice", () => {
  open({
    closureRequest: { requested: true, requestedAt: "2026-11-01T00:00:00Z" },
  });
  expect(
    screen.getByText(/You asked to close this account/i),
  ).toBeInTheDocument();
  const names = screen.getAllByRole("button").map((b) => b.textContent ?? "");
  expect(names.some((n) => /Ask to close my account/.test(n))).toBe(false);
});

it("exposes supported account alert channels with their saved state", () => {
  open();
  fireEvent.click(screen.getByRole("button", { name: "Notifications" }));
  for (const label of ["Email", "SMS"]) {
    expect(screen.getByRole("switch", { name: label })).toHaveAttribute(
      "aria-checked",
      "true",
    );
  }
  expect(
    screen.queryByRole("switch", { name: /push/i }),
  ).not.toBeInTheDocument();
});

it("offers only applied property preferences even with saved dormant settings", () => {
  open(
    {},
    {
      tenant_maintenance_access: false,
      enable_chat: true,
      accept_future_payments: true,
      require_renters_insurance: true,
    },
  );
  expect(screen.getAllByRole("switch")).toHaveLength(4);
  expect(
    screen.getByRole("switch", { name: "Listing applications" }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("switch", { name: "Caretakers and staff" }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("switch", { name: "Accept partial payments" }),
  ).toHaveAccessibleDescription(/issued rent bill through M-Pesa/i);
  expect(screen.getByRole("switch", { name: "Resident messages" })).toHaveAttribute("aria-checked", "false");
});

it("uses saved caretaker access and directs team changes to Users", async () => {
  open();
  fireEvent.click(screen.getByRole("switch", { name: "Caretakers and staff" }));
  fireEvent.click(screen.getByRole("button", { name: "Users" }));
  expect(screen.getByRole("link", { name: "Open Users" })).toHaveAttribute(
    "href",
    "/dashboard/landlord/users",
  );
  expect(
    screen.getByText(/Existing access stays in place/i),
  ).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "General" }));
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  await screen.findByText("Saved.");
  fireEvent.click(screen.getByRole("button", { name: "Users" }));
  expect(
    screen.queryByText(/Existing access stays in place/i),
  ).not.toBeInTheDocument();
});

it("links to the live payment setup and labels saved details as reference", () => {
  open();
  fireEvent.click(screen.getByRole("button", { name: "Bank" }));
  expect(
    screen.getByText(/rent goes to your verified Palpluss destination/i),
  ).toBeInTheDocument();
  expect(
    screen.getByText(/Keep payment details for your records/i),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("link", { name: "Check collection status" }),
  ).toHaveAttribute("href", "/dashboard/landlord/reconcile#collection-status");
  const names = screen.getAllByRole("button").map((b) => b.textContent ?? "");
  expect(names.some((n) => /withdraw|payout|balance/i.test(n))).toBe(false);
});

it("keeps Billing informational and makes the rule reference clear", () => {
  open({}, { mpesa_fee_payer: "landlord", card_fee_payer: "tenant" });
  fireEvent.click(screen.getByRole("button", { name: "Billing" }));
  expect(screen.queryByRole("radio")).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Save changes" }),
  ).not.toBeInTheDocument();
  expect(
    screen.getByRole("link", { name: "View rent overview" }),
  ).toHaveAttribute("href", "/dashboard/landlord/rent");

  fireEvent.click(screen.getByRole("button", { name: "Late fee" }));
  expect(
    screen.getByText(/rent bills exclude automatic late fees/i),
  ).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Add a rule" }));
  expect(
    screen.getByRole("switch", { name: "Mark rule as current" }),
  ).toBeInTheDocument();
});

it("previews each payment method only when its destination details are present", () => {
  open();
  fireEvent.click(screen.getByRole("button", { name: "Bank" }));
  fireEvent.click(screen.getByRole("button", { name: "Add payment details" }));
  const method = screen.getByRole("combobox", { name: "Payment method" });

  expect(
    screen.getByText("Enter a paybill number to see the example."),
  ).toBeInTheDocument();
  expect(
    screen.queryByText(/paybill null|Business number: null/i),
  ).not.toBeInTheDocument();
  fireEvent.change(screen.getByRole("textbox", { name: /Paybill number/i }), {
    target: { value: "123456" },
  });
  expect(screen.getByText("Business number: 123456")).toBeInTheDocument();

  fireEvent.change(method, { target: { value: "mpesa_till" } });
  expect(
    screen.getByText("Enter a till number to see the example."),
  ).toBeInTheDocument();
  expect(
    screen.queryByRole("group", { name: "Reference format" }),
  ).not.toBeInTheDocument();
  fireEvent.change(screen.getByRole("textbox", { name: /Till number/i }), {
    target: { value: "654321" },
  });
  expect(screen.getByText("Till number: 654321")).toBeInTheDocument();

  fireEvent.change(method, { target: { value: "mpesa_send_money" } });
  const phone = screen.getByRole("textbox", { name: /Your M-Pesa number/i });
  fireEvent.change(phone, { target: { value: "123" } });
  expect(
    screen.getByText("Enter a valid Kenyan mobile number to see the example."),
  ).toBeInTheDocument();
  fireEvent.change(phone, { target: { value: "0712345678" } });
  expect(screen.getByText("Phone number: 0712345678")).toBeInTheDocument();

  fireEvent.change(method, { target: { value: "bank" } });
  fireEvent.change(screen.getByRole("textbox", { name: /^Bank\b/ }), {
    target: { value: "Example Bank" },
  });
  fireEvent.change(screen.getByRole("textbox", { name: /Account name/i }), {
    target: { value: "Example Account" },
  });
  expect(
    screen.getByText(
      "Enter the bank, account name and account number to see the example.",
    ),
  ).toBeInTheDocument();
  fireEvent.change(screen.getByRole("textbox", { name: /Account number/i }), {
    target: { value: "001234" },
  });
  expect(screen.getByText("Account number: 001234")).toBeInTheDocument();
  expect(
    screen.getByRole("group", { name: "Reference format" }),
  ).toBeInTheDocument();
});

it("previews all account references without requiring a real unit or tenant phone", () => {
  open({}, null, { sampleUnit: null });
  fireEvent.click(screen.getByRole("button", { name: "Bank" }));
  fireEvent.click(screen.getByRole("button", { name: "Add payment details" }));
  fireEvent.change(screen.getByRole("textbox", { name: /Paybill number/i }), {
    target: { value: "123456" },
  });
  expect(
    screen.getByText("Account number: the unit number"),
  ).toBeInTheDocument();

  fireEvent.click(
    screen.getByRole("radio", { name: "The tenant's phone number" }),
  );
  expect(
    screen.getByText("Account number: the tenant’s phone number"),
  ).toBeInTheDocument();

  fireEvent.click(screen.getByRole("radio", { name: "A fixed reference" }));
  const fixed = screen.getByRole("textbox", { name: "Fixed reference" });
  fireEvent.change(fixed, { target: { value: "  " } });
  expect(
    screen.getByText("Enter the fixed reference to see the example."),
  ).toBeInTheDocument();
  expect(
    screen.queryByText(/Account number: the unit number/i),
  ).not.toBeInTheDocument();
  fireEvent.change(fixed, { target: { value: "LEASE-01" } });
  expect(screen.getByText("Account number: LEASE-01")).toBeInTheDocument();
});

it("shows unavailable records without hiding independent controls", () => {
  open({}, null, {
    channels: null,
    lateFeeRules: null,
    payoutDestinations: null,
  });

  fireEvent.click(screen.getByRole("button", { name: "Notifications" }));
  expect(
    screen.getByText("Account alert settings unavailable right now."),
  ).toBeInTheDocument();
  expect(
    screen.queryByRole("switch", { name: "Email" }),
  ).not.toBeInTheDocument();
  expect(
    screen.getByRole("switch", { name: "New repair request" }),
  ).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Late fee" }));
  expect(
    screen.getByText("Saved late fee rules unavailable right now."),
  ).toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Add a rule" }),
  ).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Bank" }));
  expect(
    screen.getByText("Saved payment details are unavailable right now."),
  ).toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Add payment details" }),
  ).not.toBeInTheDocument();
  expect(
    screen.getByRole("link", { name: "Check collection status" }),
  ).toHaveAttribute("href", "/dashboard/landlord/reconcile#collection-status");
});

it("keeps late-fee records available during a property preferences read failure", () => {
  open({}, null, { settingsMissing: true });
  fireEvent.click(screen.getByRole("button", { name: "Late fee" }));

  expect(screen.getByText("No late fee rules saved yet.")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Add a rule" })).toBeEnabled();
});

it("submits only current tab controls and keeps edits on the other tab pending", async () => {
  open(
    {},
    {
      marketing_sms_opt_in: true,
      notify_payment_failed: false,
      card_fee_payer: "landlord",
    },
  );
  fireEvent.click(
    screen.getByRole("switch", { name: "Accept partial payments" }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Notifications" }));

  expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled();
  expect(
    screen.queryByRole("switch", { name: /marketing|payment fails/i }),
  ).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("switch", { name: "New repair request" }));
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  await screen.findByText("Saved.");
  expect(saveLandlordSettings).toHaveBeenNthCalledWith(1, {
    notify_maintenance_submitted: false,
  });

  fireEvent.click(screen.getByRole("button", { name: "General" }));
  expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  await screen.findByText("Saved.");
  expect(saveLandlordSettings).toHaveBeenNthCalledWith(2, {
    accept_partial_payment: false,
  });
});

it("keeps a hidden schedule edit out of the save until the reminder is enabled", async () => {
  open();
  fireEvent.click(screen.getByRole("button", { name: "Notifications" }));
  const day = screen.getByRole("spinbutton", { name: "First summary day" });
  day.focus();
  fireEvent.change(day, { target: { value: "15" } });
  expect(day).toHaveFocus();
  fireEvent.click(screen.getByRole("switch", { name: "Overdue rent summary" }));
  expect(
    screen.queryByRole("spinbutton", { name: "First summary day" }),
  ).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  await screen.findByText("Saved.");
  expect(saveLandlordSettings).toHaveBeenNthCalledWith(1, {
    notify_overdue_summary: false,
  });

  fireEvent.click(screen.getByRole("switch", { name: "Overdue rent summary" }));
  expect(
    screen.getByRole("spinbutton", { name: "First summary day" }),
  ).toHaveValue(15);
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  await screen.findByText("Saved.");
  expect(saveLandlordSettings).toHaveBeenNthCalledWith(2, {
    notify_overdue_summary: true,
    overdue_summary_day_1: 15,
  });
});

it("keeps invalid visible schedule edits from being reported as saved", () => {
  open();
  fireEvent.click(screen.getByRole("button", { name: "Notifications" }));
  const day = screen.getByRole("spinbutton", { name: "Second summary day" });
  fireEvent.change(day, { target: { value: "32" } });
  fireEvent.click(screen.getByRole("switch", { name: "New repair request" }));
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  expect(day).toBeInvalid();
  expect(screen.getByRole("alert")).toHaveTextContent(
    /Check the reminder days/i,
  );
  expect(saveLandlordSettings).not.toHaveBeenCalled();
});

it.each(["billing_started", "unavailable"] as const)(
  "keeps legacy summary controls out of the %s workflow and leaves bill reminders editable",
  async (overdueSummaryStatus) => {
    open(
      {},
      {
        notify_overdue_summary: true,
        overdue_summary_day_1: 12,
        overdue_summary_day_2: 23,
      },
      { overdueSummaryStatus },
    );
    fireEvent.click(screen.getByRole("button", { name: "Notifications" }));
    expect(
      screen.queryByRole("switch", { name: "Overdue rent summary" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("spinbutton", { name: "First summary day" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("spinbutton", { name: "Second summary day" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Open rent overview" }),
    ).toHaveAttribute("href", "/dashboard/landlord/rent");
    fireEvent.click(screen.getByRole("switch", { name: "Rent due today" }));
    const save = screen.getByRole("button", { name: "Save changes" });
    await act(async () => {
      fireEvent.click(save);
    });
    expect(saveLandlordSettings).toHaveBeenCalledWith({
      tenant_notify_invoice_due_day: false,
    });
  },
);

it("links to supported rent workflows in Integrations", () => {
  open();
  fireEvent.click(screen.getByRole("button", { name: "Integrations" }));
  expect(
    screen.getByRole("link", { name: "Open rental income worksheet" }),
  ).toHaveAttribute("href", "/dashboard/landlord/reports/rental-income");
  expect(
    screen.getByRole("link", { name: "Open settlements" }),
  ).toHaveAttribute("href", "/dashboard/landlord/reconcile/settlements");
  expect(
    screen.getByRole("link", { name: "Open rent updates" }),
  ).toHaveAttribute("href", "/dashboard/landlord/rent/updates");
});

it("keeps account alerts separate and restores the switch after a failed save", async () => {
  jest.mocked(updateLandlordNotifications).mockResolvedValueOnce({
    success: false,
    error: "Couldn't save this alert.",
  });
  open();
  fireEvent.click(screen.getByRole("button", { name: "Notifications" }));
  const sms = screen.getByRole("switch", { name: "SMS" });
  fireEvent.click(sms);
  expect(sms).toHaveAttribute("aria-checked", "false");
  await waitFor(() => expect(sms).toHaveAttribute("aria-checked", "true"));
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Couldn't save this alert.",
  );
  expect(updateLandlordNotifications).toHaveBeenCalledWith({
    sms_notifications: false,
  });
  expect(saveLandlordSettings).not.toHaveBeenCalled();
});
