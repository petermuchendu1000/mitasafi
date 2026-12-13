import { fireEvent, render, screen, within } from "@testing-library/react";
import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/identity/require-admin";
import { createAdminClient } from "@/lib/supabase/admin";
import ContactReviewCasePage from "./[id]/page";
import ContactReviewPage from "./page";
import { saveContactReview } from "./actions";
import { getContactReview, listContactReviews } from "./data";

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
const caseId = "2ee7dc47-0496-4c93-b7ed-e03a8ca43638";
const submitted = "2026-12-13T06:01:00.123456+00:00";
const caseHref = `/admin/contact-review/${caseId}`;
const rpc = jest.fn();
const queueRow = {
  submission_id: caseId,
  accepted_at: submitted,
  topic: "support",
  attempt_count: 4,
  review_outcome: null,
  reviewed_at: null,
};
const failedCase = {
  ...queueRow,
  status: "failed",
  available_at: null,
  sent_at: null,
  reviewed_by: null,
  name: "Sample Sender",
  email: "visitor@example.test",
  message: "<b>Display this as plain support text</b>",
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

it("denies both reads and the action before opening the privileged contact client", async () => {
  jest
    .mocked(requireAdmin)
    .mockResolvedValue({ userId: null, error: "Admin access required." });
  const form = new FormData();
  form.set("outcome", "handled");

  await expect(listContactReviews("needs_review", null)).resolves.toEqual({
    kind: "denied",
  });
  await expect(getContactReview(caseId)).resolves.toEqual({ kind: "denied" });
  await expect(
    saveContactReview(caseId, "needs_review", {}, form),
  ).resolves.toMatchObject({ result: "error" });
  expect(createAdminClient).not.toHaveBeenCalled();
  expect(rpc).not.toHaveBeenCalled();
});

it("shows up to twenty reference rows with no message data and preserves the raw keyset cursor", async () => {
  const rows = Array.from({ length: 21 }, (_, index) => ({
    ...queueRow,
    submission_id: `a0000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
    review_outcome: "follow_up",
    reviewed_at: submitted,
    email: "must-not-appear@example.test",
  }));
  rpc.mockReturnValue(query(rows));
  render(
    await ContactReviewPage({
      searchParams: Promise.resolve({
        state: "follow_up",
        after: `${submitted}|${caseId}`,
      }),
    }),
  );

  expect(rpc).toHaveBeenCalledWith("list_public_contact_support_review", {
    p_admin_id: adminId,
    p_state: "follow_up",
    p_limit: 21,
    p_after_at: submitted,
    p_after_id: caseId,
  });
  const list = screen.getByRole("list", { name: "Contact messages" });
  expect(within(list).getAllByRole("listitem")).toHaveLength(20);
  expect(screen.getAllByText("4 delivery attempts")).toHaveLength(20);
  expect(
    screen.queryByText("must-not-appear@example.test"),
  ).not.toBeInTheDocument();
  const next = screen
    .getByRole("link", { name: "Next page" })
    .getAttribute("href");
  expect(
    new URL(next ?? "", "https://example.test").searchParams.get("after"),
  ).toBe(`${submitted}|${rows[19].submission_id}`);
});

it("uses exact reference lookup and shows an invalid reference without a detail request", async () => {
  await expect(
    ContactReviewPage({
      searchParams: Promise.resolve({ reference: caseId.toUpperCase() }),
    }),
  ).rejects.toThrow(caseHref);
  expect(rpc).not.toHaveBeenCalled();

  rpc.mockReturnValue(query([]));
  render(
    await ContactReviewPage({
      searchParams: Promise.resolve({ reference: "not-a-case" }),
    }),
  );
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Enter the full contact reference",
  );
  expect(rpc.mock.calls).toEqual([
    [
      "list_public_contact_support_review",
      {
        p_admin_id: adminId,
        p_state: "needs_review",
        p_limit: 21,
      },
    ],
  ]);
});

it("renders the exact failed message as plain text and submits only a review outcome", async () => {
  rpc.mockImplementation((operation: string) =>
    query(
      operation === "get_public_contact_support_review"
        ? failedCase
        : { status: "saved" },
    ),
  );
  render(
    await ContactReviewCasePage({ params: Promise.resolve({ id: caseId }) }),
  );
  expect(screen.getByText("visitor@example.test")).toBeVisible();
  expect(
    screen.getByText("<b>Display this as plain support text</b>"),
  ).toBeVisible();
  expect(screen.getByText("Email handoff unconfirmed")).toBeVisible();
  expect(
    screen.queryByRole("button", { name: /replay|resend|retry email/i }),
  ).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Review outcome"), {
    target: { value: "follow_up" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Record review" }));

  expect(await screen.findByRole("status")).toHaveTextContent(
    "Review recorded.",
  );
  expect(screen.getByRole("status")).toHaveFocus();
  expect(rpc.mock.calls).toEqual([
    [
      "get_public_contact_support_review",
      { p_admin_id: adminId, p_submission_id: caseId },
    ],
    [
      "record_public_contact_support_review",
      {
        p_admin_id: adminId,
        p_submission_id: caseId,
        p_expected_state: "needs_review",
        p_outcome: "follow_up",
      },
    ],
  ]);
  expect(revalidatePath).toHaveBeenCalledWith(caseHref);
});

it("lets staff mark an existing follow-up handled and reports a stale review without confirming it", async () => {
  rpc.mockImplementation((operation: string) =>
    query(
      operation === "get_public_contact_support_review"
        ? {
            ...failedCase,
            review_outcome: "follow_up",
            reviewed_at: submitted,
            reviewed_by: adminId,
          }
        : { status: "changed" },
    ),
  );
  render(
    await ContactReviewCasePage({ params: Promise.resolve({ id: caseId }) }),
  );
  expect(screen.getByText(adminId)).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Mark handled" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "This case changed.",
  );
  expect(revalidatePath).not.toHaveBeenCalled();
});

it("keeps an accepted case metadata-only with no case review action", async () => {
  rpc.mockReturnValue(
    query({
      ...failedCase,
      status: "sent",
      sent_at: submitted,
      email: null,
      name: null,
      message: null,
    }),
  );
  render(
    await ContactReviewCasePage({ params: Promise.resolve({ id: caseId }) }),
  );
  expect(screen.getByText("Accepted by the email service")).toBeVisible();
  expect(
    screen.queryByRole("heading", { name: "Submitted message" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: /record review|mark handled/i }),
  ).not.toBeInTheDocument();
});

it("fails closed for an absent reference or an invalid response with content from another record", async () => {
  rpc.mockReturnValueOnce(query(null)).mockReturnValueOnce(
    query({
      ...failedCase,
      submission_id: adminId,
    }),
  );
  await expect(getContactReview(caseId)).resolves.toEqual({ kind: "missing" });
  await expect(getContactReview(caseId)).resolves.toEqual({
    kind: "unavailable",
  });
});
