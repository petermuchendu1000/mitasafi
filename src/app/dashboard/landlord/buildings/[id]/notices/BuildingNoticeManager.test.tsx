import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { getCachedRoles, getCachedUser } from "@/lib/cache/queries";
import { createClient } from "@/lib/supabase/server";
import {
  readOwnerBuildingNotices,
  type BuildingNotice,
} from "@/lib/tenant/building-notices";
import { OwnerBuildingNotices } from "./OwnerBuildingNotices";
import { publishBuildingNotice, withdrawBuildingNotice } from "./actions";
import BuildingNoticesPage from "./page";

jest.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("not found");
  },
  redirect: (href: string) => {
    throw new Error(href);
  },
}));
jest.mock("@/lib/cache/queries", () => ({
  getCachedUser: jest.fn(),
  getCachedRoles: jest.fn(),
}));
jest.mock("@/lib/supabase/server", () => ({ createClient: jest.fn() }));
jest.mock("@/lib/tenant/building-notices", () => ({
  readOwnerBuildingNotices: jest.fn(),
}));
jest.mock("./actions", () => ({
  publishBuildingNotice: jest.fn(),
  withdrawBuildingNotice: jest.fn(),
}));

const propertyId = "00000000-0000-4000-8000-000000000001";
const ownerId = "00000000-0000-4000-8000-000000000002";
const requestKey = "00000000-0000-4000-8000-000000000003";
const noticeId = "00000000-0000-4000-8000-000000000004";
const observedAt = Date.parse("2026-12-13T09:00:00Z");
const boardPath = `/dashboard/landlord/buildings/${propertyId}/notices`;
const published: BuildingNotice = {
  id: noticeId,
  title: "Water service",
  body: "<b>Water will be off for maintenance</b>",
  publishedAt: "2026-12-11T22:00:00Z",
  expiresAt: "2027-01-10T22:00:00Z",
  withdrawnAt: null,
};

const exactFilter = jest.fn();
const selected = jest.fn();
const buildingQuery = jest.fn();

const originalRandomUUID = Object.getOwnPropertyDescriptor(
  crypto,
  "randomUUID",
);
beforeAll(() => {
  Object.defineProperty(crypto, "randomUUID", {
    configurable: true,
    value: jest.fn(() => requestKey),
  });
});
afterAll(() => {
  if (originalRandomUUID)
    Object.defineProperty(crypto, "randomUUID", originalRandomUUID);
  else Reflect.deleteProperty(crypto, "randomUUID");
});
beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(getCachedUser).mockResolvedValue({
    user: { id: ownerId },
    error: null,
  } as Awaited<ReturnType<typeof getCachedUser>>);
  jest.mocked(getCachedRoles).mockResolvedValue({
    roles: [{ role: "landlord", isVerified: true }],
    error: null,
  });
  const query = {
    select: selected,
    eq: exactFilter,
    maybeSingle: buildingQuery,
  };
  selected.mockReturnValue(query);
  exactFilter.mockReturnValue(query);
  buildingQuery.mockResolvedValue({
    data: { id: propertyId, name: "East Court" },
    error: null,
  });
  jest.mocked(createClient).mockResolvedValue({
    from: jest.fn().mockReturnValue(query),
  } as unknown as Awaited<ReturnType<typeof createClient>>);
  jest
    .mocked(readOwnerBuildingNotices)
    .mockResolvedValue({ outcome: "ok", notices: [], nextNoticeId: null });
});

function showBoard(notices: BuildingNotice[] = []) {
  return render(
    <OwnerBuildingNotices
      buildingId={propertyId}
      notices={notices}
      observedAt={observedAt}
    />,
  );
}

it("loads the exact signed-in owner's building title and its empty notice board", async () => {
  render(
    await BuildingNoticesPage({ params: Promise.resolve({ id: propertyId }) }),
  );
  expect(exactFilter.mock.calls).toEqual([
    ["id", propertyId],
    ["landlord_id", ownerId],
  ]);
  expect(readOwnerBuildingNotices).toHaveBeenCalledWith(
    ownerId,
    propertyId,
    null,
  );
  expect(screen.getByText("East Court")).toBeVisible();
  expect(screen.getByText(/current lease in this building/)).toBeVisible();
  expect(screen.getByText("No notices yet.")).toBeVisible();
});

it("scopes a single canonical cursor and links to older notices and back to the latest", async () => {
  jest.mocked(readOwnerBuildingNotices).mockResolvedValue({
    outcome: "ok",
    notices: [published],
    nextNoticeId: requestKey,
  });
  render(
    await BuildingNoticesPage({
      params: Promise.resolve({ id: propertyId }),
      searchParams: Promise.resolve({ before: noticeId.toUpperCase() }),
    }),
  );
  expect(readOwnerBuildingNotices).toHaveBeenCalledWith(
    ownerId,
    propertyId,
    noticeId,
  );
  expect(screen.getByRole("link", { name: "Older notices" })).toHaveAttribute(
    "href",
    `${boardPath}?before=${requestKey}`,
  );
  expect(screen.getByRole("link", { name: "Back to latest" })).toHaveAttribute(
    "href",
    boardPath,
  );
  expect(
    screen.getByRole("button", { name: "Withdraw notice Water service" }),
  ).toBeEnabled();
});

it("normalizes a repeated cursor to the latest notice page", async () => {
  render(
    await BuildingNoticesPage({
      params: Promise.resolve({ id: propertyId }),
      searchParams: Promise.resolve({ before: [noticeId, noticeId] }),
    }),
  );
  expect(readOwnerBuildingNotices).toHaveBeenCalledWith(
    ownerId,
    propertyId,
    null,
  );
  expect(
    screen.queryByRole("link", { name: "Back to latest" }),
  ).not.toBeInTheDocument();
});

it("offers a return to the latest notice after publishing from history", async () => {
  jest
    .mocked(publishBuildingNotice)
    .mockResolvedValue({ outcome: "published", noticeId });
  render(
    <OwnerBuildingNotices
      buildingId={propertyId}
      notices={[]}
      observedAt={observedAt}
      showBackToLatest
    />,
  );
  fireEvent.change(screen.getByLabelText("Title"), {
    target: { value: "Water service" },
  });
  fireEvent.change(screen.getByLabelText("Message"), {
    target: { value: "Water will be off this afternoon." },
  });
  fireEvent.click(screen.getByRole("button", { name: "Publish notice" }));
  expect(
    await screen.findByRole("link", { name: "View latest notices" }),
  ).toHaveAttribute("href", boardPath);
});

it("passes a signed-out owner through login to the exact board", async () => {
  jest.mocked(getCachedUser).mockResolvedValue({ user: null, error: "Not authenticated" });
  await expect(
    BuildingNoticesPage({ params: Promise.resolve({ id: propertyId }) }),
  ).rejects.toThrow(`/login?redirectTo=${encodeURIComponent(boardPath)}`);
  expect(createClient).not.toHaveBeenCalled();
  expect(readOwnerBuildingNotices).not.toHaveBeenCalled();
});

it("keeps invalid IDs and nonowned buildings away from the notice read", async () => {
  await expect(
    BuildingNoticesPage({ params: Promise.resolve({ id: "wrong" }) }),
  ).rejects.toThrow("not found");
  buildingQuery.mockResolvedValue({ data: null, error: null });
  await expect(
    BuildingNoticesPage({ params: Promise.resolve({ id: propertyId }) }),
  ).rejects.toThrow("not found");
  expect(readOwnerBuildingNotices).not.toHaveBeenCalled();
});

it("keeps a non-landlord from loading the notice board and shows a recoverable read error for the owner", async () => {
  jest.mocked(getCachedRoles).mockResolvedValue({ roles: [], error: null });
  await expect(
    BuildingNoticesPage({ params: Promise.resolve({ id: propertyId }) }),
  ).rejects.toThrow("/dashboard");
  expect(createClient).not.toHaveBeenCalled();
  expect(readOwnerBuildingNotices).not.toHaveBeenCalled();
  jest.mocked(getCachedRoles).mockResolvedValue({
    roles: [{ role: "landlord", isVerified: true }],
    error: null,
  });
  jest.mocked(readOwnerBuildingNotices).mockResolvedValue({ outcome: "error" });
  render(
    await BuildingNoticesPage({ params: Promise.resolve({ id: propertyId }) }),
  );
  expect(screen.getByRole("alert")).toHaveTextContent(
    "We couldn’t load building notices.",
  );
  expect(screen.getByRole("link", { name: "Try again" })).toHaveAttribute(
    "href",
    boardPath,
  );
  expect(
    screen.queryByRole("button", { name: "Publish notice" }),
  ).not.toBeInTheDocument();
});

it("preserves the draft and uses one request key through ambiguous publication, even on duplicate submissions", async () => {
  type Result = Awaited<ReturnType<typeof publishBuildingNotice>>;
  let finish: (result: Result) => void = () => {};
  jest
    .mocked(publishBuildingNotice)
    .mockImplementationOnce(
      () =>
        new Promise<Result>((resolve) => {
          finish = resolve;
        }),
    )
    .mockResolvedValueOnce({ outcome: "existing", noticeId });

  showBoard();
  const title = screen.getByRole("textbox", { name: "Title" });
  const body = screen.getByRole("textbox", { name: "Message" });
  fireEvent.change(title, { target: { value: " Water service " } });
  fireEvent.change(body, {
    target: { value: " Water will be off for maintenance. " },
  });
  const form = screen.getByRole("form", { name: "New notice" });
  fireEvent.submit(form);
  fireEvent.submit(form);
  expect(publishBuildingNotice).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("button", { name: "Publishing…" })).toBeDisabled();

  await act(async () => finish({ outcome: "error" }));
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Retry to check the same notice.",
  );
  expect(title).toHaveValue(" Water service ");
  expect(body).toHaveValue(" Water will be off for maintenance. ");
  expect(title).toHaveAttribute("readonly");
  expect(body).toHaveAttribute("readonly");
  fireEvent.click(screen.getByRole("button", { name: "Retry publish" }));

  const receipt = await screen.findByRole("status");
  expect(receipt).toHaveTextContent("Request already received.");
  expect(receipt).toHaveFocus();
  expect(title).toHaveValue("");
  expect(body).toHaveValue("");
  expect(crypto.randomUUID).toHaveBeenCalledTimes(1);
  const request = {
    requestKey,
    title: "Water service",
    body: "Water will be off for maintenance.",
  };
  expect(jest.mocked(publishBuildingNotice).mock.calls).toEqual([
    [propertyId, request],
    [propertyId, request],
  ]);
});

it("retains values after definitive invalid input, then clears them after a publish", async () => {
  jest
    .mocked(publishBuildingNotice)
    .mockResolvedValueOnce({ outcome: "invalid" })
    .mockResolvedValueOnce({ outcome: "published", noticeId });
  showBoard();
  const title = screen.getByLabelText("Title");
  const message = screen.getByLabelText("Message");
  expect(title).toHaveAttribute("maxlength", "80");
  expect(message).toHaveAttribute("maxlength", "1000");
  fireEvent.change(title, { target: { value: "Water service" } });
  fireEvent.change(message, {
    target: { value: "Water will be off this afternoon." },
  });
  fireEvent.click(screen.getByRole("button", { name: "Publish notice" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Check the title and message",
  );
  expect(title).toHaveValue("Water service");
  expect(title).not.toHaveAttribute("readonly");

  fireEvent.click(screen.getByRole("button", { name: "Publish notice" }));
  expect(await screen.findByRole("status")).toHaveTextContent(
    "Notice published in My Home.",
  );
  expect(title).toHaveValue("");
});

it("cancels withdrawal with restored focus and hides the notice after one confirmed withdrawal", async () => {
  type Result = Awaited<ReturnType<typeof withdrawBuildingNotice>>;
  let finish: (result: Result) => void = () => {};
  jest.mocked(withdrawBuildingNotice).mockImplementationOnce(
    () =>
      new Promise<Result>((resolve) => {
        finish = resolve;
      }),
  );
  showBoard([published]);

  const card = within(screen.getByRole("list", { name: "Building notices" }));
  expect(card.getByText(published.body!)).toBeVisible();
  expect(card.getByText(/12 Dec 2026.*EAT/)).toBeVisible();
  const withdraw = card.getByRole("button", {
    name: "Withdraw notice Water service",
  });
  fireEvent.click(withdraw);
  const cancel = card.getByRole("button", { name: "Keep notice" });
  expect(cancel).toHaveFocus();
  fireEvent.click(cancel);
  const reopenedWithdraw = card.getByRole("button", {
    name: "Withdraw notice Water service",
  });
  expect(reopenedWithdraw).toHaveFocus();
  expect(withdrawBuildingNotice).not.toHaveBeenCalled();
  fireEvent.click(reopenedWithdraw);
  const confirm = card.getByRole("button", { name: "Confirm withdrawal" });
  fireEvent.click(confirm);
  fireEvent.click(confirm);
  expect(withdrawBuildingNotice).toHaveBeenCalledTimes(1);
  expect(withdrawBuildingNotice).toHaveBeenCalledWith(propertyId, noticeId);

  await act(async () => finish({ outcome: "withdrawn", noticeId }));
  expect(card.getByRole("heading", { name: "Withdrawn notice" })).toBeVisible();
  expect(card.getByRole("status")).toHaveFocus();
  expect(card.queryByText(published.body!)).not.toBeInTheDocument();
  expect(card.queryByText(published.title!)).not.toBeInTheDocument();
});

it("keeps withdrawn and expired notice history metadata-only", () => {
  showBoard([
    { ...published, withdrawnAt: "2026-12-13T08:00:00Z" },
    { ...published, id: requestKey, expiresAt: "2026-12-13T08:00:00Z" },
  ]);
  expect(
    screen.getByRole("heading", { name: "Withdrawn notice" }),
  ).toBeVisible();
  expect(screen.getByRole("heading", { name: "Expired notice" })).toBeVisible();
  expect(screen.queryByText(published.title!)).not.toBeInTheDocument();
  expect(screen.queryByText(published.body!)).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: /withdraw notice/i }),
  ).not.toBeInTheDocument();
});
