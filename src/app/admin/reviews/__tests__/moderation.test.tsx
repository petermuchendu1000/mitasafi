import { act, fireEvent, render, screen } from "@testing-library/react";
import ReviewModerationPage from "../page";

const queue = jest.fn();
const decide = jest.fn();
const refresh = jest.fn();

jest.mock("@/lib/services/review-moderation", () => ({
  getReviewModerationQueue: (...args: unknown[]) => queue(...args),
  decideReviewModeration: (...args: unknown[]) => decide(...args),
}));

jest.mock("next/navigation", () => ({
  redirect: (href: string) => {
    throw new Error(href);
  },
  useRouter: () => ({ refresh }),
}));

const reportId = "51816961-b307-4af7-8e3b-747081d80df1";
const reviewId = "7db07574-5f2c-43d7-9acc-046078c7397c";
const photo = `/api/services/review-photos/${reviewId}/0?report=${reportId}`;

const report = {
  id: reportId,
  reviewId,
  reason: "Review appears to be about a different job.",
  status: "pending",
  reportedAt: "2026-12-06T09:00:00Z",
  updatedAt: "2026-12-06T09:00:00Z",
  decidedAt: null,
  decisionReason: null,
  warningTarget: null,
  restoredAt: null,
  restoreReason: null,
  photos: [photo],
  additionalReports: [
    {
      reason: "The job was never booked here.",
      reportedAt: "2026-12-06T09:15:00Z",
    },
  ],
  providerName: "Juja Home Care",
  rating: 2,
  title: "A late visit",
  text: "The technician arrived after the agreed time.",
  providerReply: "We have asked the customer to contact us.",
};

function page(searchParams: Record<string, string | string[]> = {}) {
  return ReviewModerationPage({ searchParams: Promise.resolve(searchParams) });
}

function button(name: string) {
  return screen.getByRole("button", { name });
}

beforeEach(() => {
  jest.resetAllMocks();
  queue.mockResolvedValue({
    items: [report],
    total: 1,
    totalPages: 1,
    page: 1,
  });
});

it("shows the report and evidence, and confirms before keeping the review public", async () => {
  decide.mockResolvedValue({ success: true });
  render(await page({ filter: ["reviewed", "pending"], page: "2.5" }));
  expect(queue).toHaveBeenCalledWith(1, "pending");
  expect(screen.getByRole("link", { name: "Needs review" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  expect(
    screen.getByRole("heading", { name: report.providerName }),
  ).toBeVisible();
  expect(screen.getByText("2 out of 5 stars")).toBeInTheDocument();
  for (const text of [
    report.reason,
    report.title,
    report.text,
    report.providerReply,
  ]) {
    expect(screen.getByText(text)).toBeVisible();
  }
  fireEvent.click(screen.getByText("Review photos (1)"));
  expect(screen.getByRole("img", { name: "Review photo 1" })).toHaveAttribute(
    "src",
    photo,
  );
  expect(screen.getByRole("link", { name: "Review photo 1" })).toHaveAttribute(
    "href",
    photo,
  );
  fireEvent.click(screen.getByText("Additional reports (1)"));
  expect(screen.getByText(report.additionalReports[0].reason)).toBeVisible();

  fireEvent.click(button("Keep review"));
  expect(
    screen.getByRole("heading", { name: "Keep this review visible?" }),
  ).toHaveFocus();
  expect(decide).not.toHaveBeenCalled();
  fireEvent.click(button("Cancel"));
  expect(button("Keep review")).toHaveFocus();
  fireEvent.click(button("Keep review"));
  fireEvent.click(button("Confirm keep"));

  expect(await screen.findByRole("status")).toHaveTextContent(
    "Review kept public.",
  );
  expect(decide).toHaveBeenCalledWith(
    report.id,
    "kept",
    undefined,
    undefined,
    report.updatedAt,
  );
  expect(refresh).toHaveBeenCalledTimes(1);
});

it("only renders photo links scoped to the current report and review", async () => {
  queue.mockResolvedValue({
    items: [
      {
        ...report,
        photos: [
          photo,
          `https://legacy.example.test${photo}`,
          `/api/services/review-photos/${reviewId}/1?report=another-report`,
          `/api/services/review-photos/another-review/1?report=${reportId}`,
        ],
      },
    ],
    total: 1,
    totalPages: 1,
    page: 1,
  });
  render(await page());
  fireEvent.click(screen.getByText("Review photos (4)"));
  expect(screen.getAllByRole("img", { name: /Review photo/ })).toHaveLength(1);
  expect(screen.getAllByRole("link", { name: /Review photo/ })).toHaveLength(1);
  expect(screen.getAllByText("Photo unavailable")).toHaveLength(3);
});

it("selects the warning recipient explicitly, excludes report text and keeps focus after refreshing", async () => {
  decide.mockResolvedValue({ success: true });
  const { rerender } = render(await page());
  fireEvent.click(button("Send warning"));
  const message = screen.getByRole("textbox", { name: "Warning message" });
  const reviewer = screen.getByRole("radio", { name: "Reviewer" });
  expect(message).toHaveValue("");
  fireEvent.change(message, {
    target: { value: "  Please keep replies about the booking. " },
  });
  fireEvent.click(button("Confirm warning"));
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Choose who should receive this warning",
  );
  expect(reviewer).toHaveFocus();
  expect(decide).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole("radio", { name: "Provider who replied" }));
  fireEvent.click(button("Confirm warning"));
  expect(await screen.findByRole("status")).toHaveTextContent("Warning sent.");
  expect(decide).toHaveBeenCalledWith(
    report.id,
    "warned",
    "Please keep replies about the booking.",
    "provider",
    report.updatedAt,
  );

  queue.mockResolvedValue({ items: [], total: 0, totalPages: 0, page: 1 });
  rerender(await page());
  expect(screen.getByRole("status")).toHaveFocus();
  expect(
    screen.getByRole("heading", { name: "No reports need review" }),
  ).toBeVisible();
});

it("only offers the reviewer without a reply and sends a pending warning once", async () => {
  queue.mockResolvedValue({
    items: [{ ...report, providerReply: null }],
    total: 1,
    totalPages: 1,
    page: 1,
  });
  let finish: (outcome: { success: boolean }) => void = () => {};
  decide.mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  render(await page());
  fireEvent.click(button("Send warning"));
  expect(
    screen.queryByRole("radio", { name: "Provider who replied" }),
  ).toBeNull();
  expect(screen.getByText("Recipient is the reviewer.")).toBeVisible();

  const message = screen.getByRole("textbox", { name: "Warning message" });
  fireEvent.click(button("Confirm warning"));
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Write the warning message.",
  );
  fireEvent.change(message, {
    target: { value: "Please remove the identifying information." },
  });
  fireEvent.click(button("Confirm warning"));
  expect(button("Sending…")).toHaveAttribute("aria-disabled", "true");
  expect(button("Cancel")).toBeDisabled();
  fireEvent.click(button("Sending…"));
  expect(decide).toHaveBeenCalledTimes(1);
  expect(decide).toHaveBeenCalledWith(
    report.id,
    "warned",
    "Please remove the identifying information.",
    "reviewer",
    report.updatedAt,
  );

  await act(async () => {
    finish({ success: true });
  });
  expect(screen.getByRole("status")).toHaveTextContent("Warning sent.");
});

it("restores a hidden review with a separate reason and retains both decisions", async () => {
  const hidden = {
    ...report,
    status: "hidden",
    decidedAt: "2026-12-06T10:00:00Z",
    decisionReason: "Wrong business.",
  };
  queue.mockResolvedValue({
    items: [hidden],
    total: 1,
    totalPages: 1,
    page: 1,
  });
  decide.mockResolvedValue({ success: true });
  const { rerender } = render(await page({ filter: "reviewed" }));
  fireEvent.click(button("Restore review"));
  const reason = screen.getByRole("textbox", { name: "Reason for restoring" });
  fireEvent.click(button("Confirm restore"));
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Enter a reason for restoring",
  );
  expect(decide).not.toHaveBeenCalled();
  fireEvent.change(reason, { target: { value: "The booking belongs here." } });
  fireEvent.click(button("Confirm restore"));
  expect(await screen.findByRole("status")).toHaveTextContent(
    "Review restored.",
  );
  expect(decide).toHaveBeenCalledWith(
    report.id,
    "restored",
    "The booking belongs here.",
    undefined,
    report.updatedAt,
  );

  queue.mockResolvedValue({
    items: [
      {
        ...hidden,
        status: "restored",
        restoredAt: "2026-12-06T12:00:00Z",
        restoreReason: "The booking belongs here.",
      },
    ],
    total: 1,
    totalPages: 1,
    page: 1,
  });
  rerender(await page({ filter: "reviewed" }));
  expect(screen.getByText("Wrong business.")).toBeVisible();
  expect(screen.getByText("The booking belongs here.")).toBeVisible();
  expect(screen.getByText("Reason for hiding")).toBeVisible();
  expect(screen.getByText("Reason for restoring")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Restore review" })).toBeNull();
});

it("offers a refresh instead of another decision for a stale report", async () => {
  decide.mockResolvedValue({
    success: false,
    stale: true,
    error: "This report changed.",
  });
  const { rerender } = render(await page());
  fireEvent.click(button("Keep review"));
  fireEvent.click(button("Confirm keep"));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "This report changed.",
  );
  expect(button("Refresh reports")).toHaveFocus();
  expect(screen.queryByRole("button", { name: "Confirm keep" })).toBeNull();
  fireEvent.click(button("Refresh reports"));
  expect(await screen.findByRole("status")).toHaveFocus();
  expect(refresh).toHaveBeenCalledTimes(1);

  queue.mockResolvedValue({
    items: [
      {
        ...report,
        updatedAt: "2026-12-06T11:00:00Z",
        providerReply: "This reply was edited.",
      },
    ],
    total: 1,
    totalPages: 1,
    page: 1,
  });
  rerender(await page());
  expect(screen.getByText("This reply was edited.")).toBeVisible();
  expect(button("Keep review")).toBeEnabled();
  expect(screen.getByRole("status")).toHaveFocus();
});

it("requires an audit reason to hide a review and retains the reason if saving fails", async () => {
  decide.mockResolvedValueOnce({
    success: false,
    error: "Try again in a moment.",
  });
  decide.mockResolvedValueOnce({ success: true });
  render(await page());
  fireEvent.click(button("Hide review"));
  const reason = screen.getByRole("textbox", { name: "Reason for hiding" });
  expect(reason).toHaveAttribute("maxlength", "500");

  fireEvent.change(reason, { target: { value: "  " } });
  fireEvent.click(button("Confirm hide"));
  expect(screen.getByRole("alert")).toHaveTextContent("Enter a reason");
  expect(reason).toHaveFocus();
  expect(decide).not.toHaveBeenCalled();

  fireEvent.change(reason, { target: { value: "x".repeat(501) } });
  fireEvent.click(button("Confirm hide"));
  expect(screen.getByRole("alert")).toHaveTextContent(
    "500 characters or fewer",
  );
  expect(decide).not.toHaveBeenCalled();

  const value = "  The text describes another business.  ";
  fireEvent.change(reason, { target: { value } });
  fireEvent.click(button("Confirm hide"));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Try again in a moment.",
  );
  expect(reason).toHaveValue(value);
  expect(refresh).not.toHaveBeenCalled();

  fireEvent.click(button("Confirm hide"));
  expect(await screen.findByRole("status")).toHaveTextContent("Review hidden.");
  expect(decide).toHaveBeenLastCalledWith(
    report.id,
    "hidden",
    value.trim(),
    undefined,
    report.updatedAt,
  );
  expect(refresh).toHaveBeenCalledTimes(1);
});

it("renders decisions and audit evidence on the reviewed tab while preserving pagination", async () => {
  queue.mockResolvedValue({
    items: [
      {
        ...report,
        status: "hidden",
        decidedAt: "2026-12-06T10:00:00Z",
        decisionReason: "Wrong business.",
      },
    ],
    total: 20,
    totalPages: 3,
    page: 2,
  });
  render(await page({ filter: "reviewed", page: "2" }));
  expect(queue).toHaveBeenCalledWith(2, "reviewed");
  expect(screen.getByRole("link", { name: "Reviewed" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  expect(screen.getByText("Hidden", { exact: true })).toBeVisible();
  expect(screen.getByText("Wrong business.")).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "Hide review" }),
  ).not.toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Previous" })).toHaveAttribute(
    "href",
    "/admin/reviews?filter=reviewed",
  );
  expect(screen.getByRole("link", { name: "Next" })).toHaveAttribute(
    "href",
    "/admin/reviews?filter=reviewed&page=3",
  );
});

it("distinguishes a failed fetch from a queue with no reports", async () => {
  queue.mockResolvedValueOnce({
    items: [],
    total: 0,
    totalPages: 0,
    page: 3,
    error: true,
  });
  const { rerender } = render(await page({ filter: "reviewed", page: "3" }));
  expect(
    screen.getByRole("heading", { name: "Couldn’t load reports" }),
  ).toBeVisible();
  expect(screen.getByRole("link", { name: "Try again" })).toHaveAttribute(
    "href",
    "/admin/reviews?filter=reviewed&page=3",
  );

  queue.mockResolvedValue({ items: [], total: 0, totalPages: 0, page: 1 });
  await expect(page({ filter: "reviewed", page: "3" })).rejects.toThrow(
    "/admin/reviews?filter=reviewed",
  );
  rerender(await page({ filter: "reviewed" }));
  expect(
    screen.getByRole("heading", { name: "No reviewed reports yet" }),
  ).toBeVisible();
});
