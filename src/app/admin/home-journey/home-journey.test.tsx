import { fireEvent, render, screen, within } from "@testing-library/react";
import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/identity/require-admin";
import { createAdminClient } from "@/lib/supabase/admin";
import HomeJourneyLeadPage from "./[id]/page";
import HomeJourneyPage from "./page";
import { saveHomeJourneyLead } from "./actions";
import { getHomeJourneyLead, listHomeJourneyLeads } from "./data";

jest.mock("server-only", () => ({}), { virtual: true });
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(path);
  },
}));
jest.mock("@/lib/identity/require-admin", () => ({ requireAdmin: jest.fn() }));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));

const adminId = "1511b099-3c1d-46cc-95ef-018d0df4f21c";
const leadId = "2ee7dc47-0496-4c93-b7ed-e03a8ca43638";
const listingId = "60000000-0000-4000-8000-000000000001";
const submitted = "2026-12-20T06:01:00.123456+00:00";
const leadHref = `/admin/home-journey/${leadId}`;
const rpc = jest.fn();
const queueRow = {
  id: leadId,
  lead_type: "search",
  intent: "rent",
  listing_id: null,
  name: "Sample Sender",
  status: "new",
  created_at: submitted,
  updated_at: submitted,
};
const detailedLead = {
  ...queueRow,
  lead_type: "property",
  intent: "sale",
  listing_id: listingId,
  name: "Amina Buyer",
  email: "buyer@example.test",
  phone: "+254712345678",
  criteria: { intent: "sale", location: "nairobi", note: "<b>Criteria</b>" },
  message: "<b>Display this as plain request text</b>",
  admin_notes: null,
};

function query(data: unknown, error: unknown = null) {
  return {
    abortSignal: () =>
      Object.assign(Promise.resolve({ data, error }), {
        maybeSingle: async () => ({ data, error }),
      }),
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  rpc.mockReset();
  jest.mocked(requireAdmin).mockResolvedValue({ userId: adminId, error: null });
  jest
    .mocked(createAdminClient)
    .mockReturnValue({ rpc } as unknown as ReturnType<
      typeof createAdminClient
    >);
});

beforeAll(() => {
  if (!AbortSignal.timeout) {
    Object.defineProperty(AbortSignal, "timeout", {
      configurable: true,
      value: () => new AbortController().signal,
    });
  }
});

it("denies both reads and the action before opening the privileged lead client", async () => {
  jest
    .mocked(requireAdmin)
    .mockResolvedValue({ userId: null, error: "Admin access required." });
  const form = new FormData();
  form.set("status", "in_progress");
  form.set("admin_notes", "Call the applicant");

  await expect(listHomeJourneyLeads("new", null)).resolves.toEqual({
    kind: "denied",
  });
  await expect(getHomeJourneyLead(leadId)).resolves.toEqual({ kind: "denied" });
  await expect(
    saveHomeJourneyLead(leadId, "new", {}, form),
  ).resolves.toMatchObject({ result: "error" });
  expect(createAdminClient).not.toHaveBeenCalled();
  expect(rpc).not.toHaveBeenCalled();
});

it("shows twenty queue rows without contact fields and preserves the raw keyset cursor", async () => {
  const rows = Array.from({ length: 21 }, (_, index) => ({
    ...queueRow,
    id: `a0000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
    status: "in_progress",
    email: "must-not-appear@example.test",
  }));
  rpc.mockReturnValue(query(rows));
  render(
    await HomeJourneyPage({
      searchParams: Promise.resolve({
        status: "in_progress",
        after: `${submitted}|${leadId}`,
      }),
    }),
  );

  expect(rpc).toHaveBeenCalledWith("list_home_journey_leads", {
    p_admin_id: adminId,
    p_status: "in_progress",
    p_limit: 21,
    p_after_at: submitted,
    p_after_id: leadId,
  });
  const list = screen.getByRole("list", { name: "Home journey leads" });
  expect(within(list).getAllByRole("listitem")).toHaveLength(20);
  expect(
    screen.queryByText("must-not-appear@example.test"),
  ).not.toBeInTheDocument();
  const next = screen
    .getByRole("link", { name: "Next page" })
    .getAttribute("href");
  expect(
    new URL(next ?? "", "https://example.test").searchParams.get("after"),
  ).toBe(`${submitted}|${rows[19].id}`);
});

it("uses exact reference lookup and shows an invalid reference without a detail request", async () => {
  await expect(
    HomeJourneyPage({
      searchParams: Promise.resolve({ reference: leadId.toUpperCase() }),
    }),
  ).rejects.toThrow(leadHref);
  expect(rpc).not.toHaveBeenCalled();

  rpc.mockReturnValue(query([]));
  render(
    await HomeJourneyPage({
      searchParams: Promise.resolve({ reference: "not-a-lead" }),
    }),
  );
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Enter the full lead reference",
  );
  expect(rpc.mock.calls).toEqual([
    [
      "list_home_journey_leads",
      {
        p_admin_id: adminId,
        p_status: "new",
        p_limit: 21,
      },
    ],
  ]);
});

it("renders private details as plain text and submits an optimistic status and notes update", async () => {
  rpc.mockImplementation((operation: string) =>
    query(
      operation === "get_home_journey_lead"
        ? detailedLead
        : { status: "saved" },
    ),
  );
  render(
    await HomeJourneyLeadPage({ params: Promise.resolve({ id: leadId }) }),
  );
  expect(screen.getByText("buyer@example.test")).toBeVisible();
  expect(screen.getByText("+254712345678")).toBeVisible();
  expect(
    screen.getByText("<b>Display this as plain request text</b>"),
  ).toBeVisible();
  expect(document.querySelector("pre")).toHaveTextContent("<b>Criteria</b>");
  expect(document.querySelector("pre b")).toBeNull();

  fireEvent.change(screen.getByLabelText("Lead status"), {
    target: { value: "in_progress" },
  });
  fireEvent.change(screen.getByLabelText("Admin notes (optional)"), {
    target: { value: "Called the applicant" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save lead" }));

  expect(await screen.findByRole("status")).toHaveTextContent("Lead updated.");
  expect(screen.getByRole("status")).toHaveFocus();
  expect(rpc.mock.calls).toEqual([
    [
      "get_home_journey_lead",
      { p_admin_id: adminId, p_lead_id: leadId },
    ],
    [
      "update_home_journey_lead",
      {
        p_admin_id: adminId,
        p_lead_id: leadId,
        p_expected_status: "new",
        p_status: "in_progress",
        p_admin_notes: "Called the applicant",
      },
    ],
  ]);
  expect(revalidatePath).toHaveBeenCalledWith("/admin/home-journey");
  expect(revalidatePath).toHaveBeenCalledWith(leadHref);
});

it("reports a stale lead without confirming the update", async () => {
  rpc.mockImplementation((operation: string) =>
    query(
      operation === "get_home_journey_lead"
        ? detailedLead
        : { status: "changed" },
    ),
  );
  render(
    await HomeJourneyLeadPage({ params: Promise.resolve({ id: leadId }) }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Save lead" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "This lead changed or is unavailable",
  );
  expect(revalidatePath).not.toHaveBeenCalled();
});

it("treats an unchanged update as acknowledged without claiming new changes", async () => {
  rpc.mockReturnValue(query({ status: "unchanged" }));
  const form = new FormData();
  form.set("status", "new");
  form.set("admin_notes", "");
  await expect(
    saveHomeJourneyLead(leadId, "new", {}, form),
  ).resolves.toEqual({ result: "saved", message: "No changes to save." });
  expect(rpc).toHaveBeenCalledWith("update_home_journey_lead", {
    p_admin_id: adminId,
    p_lead_id: leadId,
    p_expected_status: "new",
    p_status: "new",
    p_admin_notes: null,
  });
});

it("fails closed for an absent reference or a response from another record", async () => {
  rpc.mockReturnValueOnce(query(null)).mockReturnValueOnce(
    query({ ...detailedLead, id: adminId }),
  );
  await expect(getHomeJourneyLead(leadId)).resolves.toEqual({ kind: "missing" });
  await expect(getHomeJourneyLead(leadId)).resolves.toEqual({
    kind: "unavailable",
  });
});
