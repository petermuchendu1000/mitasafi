import { render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import BuildingNoticesPage from "./page";

const getUser = jest.fn();
const readResidentBuildingNotices = jest.fn();

jest.mock("next/navigation", () => ({
  redirect: (path: string): never => {
    throw new Error(path);
  },
  notFound: (): never => {
    throw new Error("not found");
  },
}));
jest.mock("@/components/dashboard/services", () => ({
  CustomerDashboardShell: ({ children }: { children: ReactNode }) => (
    <main>{children}</main>
  ),
}));
jest.mock("@/lib/services/dashboard", () => ({
  getCustomerUnreadMessageCount: async () => 0,
}));
jest.mock("@/lib/supabase/server", () => ({
  createClient: () => ({
    auth: { getUser: () => getUser() },
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: null }),
        }),
      }),
    }),
  }),
}));
jest.mock("@/lib/tenant/building-notices", () => ({
  readResidentBuildingNotices: (
    actorId: string,
    leaseId: string,
    beforeId: string | undefined,
  ) => readResidentBuildingNotices(actorId, leaseId, beforeId),
}));

const leaseId = "4e42e27f-fcd2-4d19-b9d2-2ed44cb2180b";
const firstCursor = "50471597-832d-4fbd-90d2-51431628ac49";
const nextCursor = "6de37f9f-63cd-4a50-9de6-e5419490ef88";
const noticeHref = `/dashboard/rent/building-notices/${leaseId}`;
const home = {
  outcome: "ok",
  buildingName: "Kilimani Heights",
  unitLabel: "A1",
  nextNoticeId: null,
};

function loadPage(requestedLease = leaseId, before?: string | string[]) {
  return BuildingNoticesPage({
    params: Promise.resolve({ leaseId: requestedLease }),
    searchParams: Promise.resolve({ before }),
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  getUser.mockResolvedValue({ data: { user: { id: "resident-user" } } });
  readResidentBuildingNotices.mockResolvedValue({ ...home, notices: [] });
});

it("shows building management notices for this lease with plain text and Nairobi dates", async () => {
  const body = "Water will be off from 08:00.\n<b>Kitchen supply only</b>";
  const publishedAt = "2026-12-13T21:30:00.000Z";
  const expiresAt = "2026-12-15T05:00:00.000Z";
  readResidentBuildingNotices.mockResolvedValue({
    ...home,
    notices: [
      {
        id: "notice-1",
        title: "Water supply interruption",
        body,
        publishedAt,
        expiresAt,
        withdrawnAt: null,
      },
    ],
  });
  render(await loadPage());

  expect(readResidentBuildingNotices).toHaveBeenCalledWith(
    "resident-user",
    leaseId,
    undefined,
  );
  expect(
    screen.getByRole("heading", { level: 1, name: "Building notices" }),
  ).toBeVisible();
  expect(screen.getByText("Kilimani Heights · Unit A1")).toBeVisible();
  expect(screen.getByRole("link", { name: "Back to my home" })).toHaveAttribute(
    "href",
    `/dashboard/rent?lease=${leaseId}`,
  );
  const notice = within(screen.getByRole("article"));
  expect(
    notice.getByRole("heading", { name: "Water supply interruption" }),
  ).toBeVisible();
  expect(notice.getByText(/Building management/)).toBeVisible();
  expect(notice.getByText(/Water will be off/).textContent).toBe(body);
  expect(
    notice.queryByText("Kitchen supply only", { selector: "b" }),
  ).toBeNull();
  expect(
    notice.getByText(/14 Dec 2026.*00:30/, { selector: "time" }),
  ).toHaveAttribute("datetime", publishedAt);
  expect(
    notice.getByText(/15 Dec 2026.*08:00/, { selector: "time" }),
  ).toHaveAttribute("datetime", expiresAt);
});

it("withholds withdrawn and incomplete notices and their timestamps", async () => {
  readResidentBuildingNotices.mockResolvedValue({
    ...home,
    notices: [
      {
        id: "notice-2",
        title: "Old notice title",
        body: "Old notice contents",
        publishedAt: "2026-12-13T06:30:00.000Z",
        expiresAt: "2026-12-15T05:00:00.000Z",
        withdrawnAt: "2026-12-14T10:00:00.000Z",
      },
      {
        id: "missing-title",
        title: null,
        body: "Body without a title",
        publishedAt: "2026-12-13T06:30:00.000Z",
        expiresAt: "2026-12-15T05:00:00.000Z",
        withdrawnAt: null,
      },
      {
        id: "missing-body",
        title: "Title without a body",
        body: " ",
        publishedAt: "2026-12-13T06:30:00.000Z",
        expiresAt: "2026-12-15T05:00:00.000Z",
        withdrawnAt: null,
      },
    ],
  });
  render(await loadPage());

  expect(screen.getByText("No building notices yet.")).toBeVisible();
  expect(screen.queryByRole("article")).toBeNull();
  expect(document.querySelector("time")).toBeNull();
  expect(screen.queryByText(/withdrawn|Old notice|without a/)).toBeNull();
});

it("distinguishes an empty board from a temporary error and retries the same board", async () => {
  const view = render(await loadPage());
  expect(screen.getByText("No building notices yet.")).toBeVisible();

  readResidentBuildingNotices.mockResolvedValue({ outcome: "error" });
  view.rerender(await loadPage());
  expect(screen.getByRole("alert")).toHaveTextContent(
    "We couldn’t load building notices.",
  );
  expect(screen.queryByText("No building notices yet.")).toBeNull();
  expect(
    screen.getByRole("button", { name: "Try again" }).closest("form"),
  ).toHaveAttribute("action", noticeHref);
});

it("preserves the exact notice board when a resident signs in", async () => {
  getUser.mockResolvedValue({ data: { user: null } });
  await expect(loadPage()).rejects.toThrow(
    `/login?redirectTo=${encodeURIComponent(noticeHref)}`,
  );
  expect(readResidentBuildingNotices).not.toHaveBeenCalled();
});

it("links older pages and returns to the latest notices for the same lease", async () => {
  readResidentBuildingNotices.mockResolvedValue({
    ...home,
    notices: [],
    nextNoticeId: firstCursor,
  });
  const view = render(await loadPage());
  expect(screen.getByRole("link", { name: "Older notices" })).toHaveAttribute(
    "href",
    `${noticeHref}?before=${firstCursor}`,
  );
  expect(screen.queryByRole("link", { name: "Back to latest" })).toBeNull();

  readResidentBuildingNotices.mockResolvedValue({
    ...home,
    notices: [],
    nextNoticeId: nextCursor,
  });
  view.rerender(await loadPage(leaseId, firstCursor.toUpperCase()));
  expect(readResidentBuildingNotices).toHaveBeenLastCalledWith(
    "resident-user",
    leaseId,
    firstCursor,
  );
  expect(screen.getByRole("link", { name: "Back to latest" })).toHaveAttribute(
    "href",
    noticeHref,
  );
  expect(screen.getByRole("link", { name: "Older notices" })).toHaveAttribute(
    "href",
    `${noticeHref}?before=${nextCursor}`,
  );

  readResidentBuildingNotices.mockResolvedValue({ ...home, notices: [] });
  view.rerender(await loadPage(leaseId, nextCursor));
  expect(screen.getByText("No older notices to show.")).toBeVisible();
  expect(screen.queryByRole("link", { name: "Older notices" })).toBeNull();
});

it("preserves a valid cursor during login and same-board error retry", async () => {
  getUser.mockResolvedValueOnce({ data: { user: null } });
  await expect(loadPage(leaseId, firstCursor)).rejects.toThrow(
    `/login?redirectTo=${encodeURIComponent(`${noticeHref}?before=${firstCursor}`)}`,
  );
  expect(readResidentBuildingNotices).not.toHaveBeenCalled();

  readResidentBuildingNotices.mockResolvedValue({ outcome: "error" });
  render(await loadPage(leaseId, firstCursor));
  const retry = screen
    .getByRole("button", { name: "Try again" })
    .closest("form");
  expect(retry).toHaveAttribute("action", noticeHref);
  expect(new FormData(retry ?? undefined).get("before")).toBe(firstCursor);
});

it("loads the latest notices for an invalid or repeated cursor", async () => {
  const view = render(await loadPage(leaseId, "invalid-cursor"));
  expect(readResidentBuildingNotices).toHaveBeenLastCalledWith(
    "resident-user",
    leaseId,
    undefined,
  );
  expect(screen.queryByRole("link", { name: "Back to latest" })).toBeNull();

  view.rerender(await loadPage(leaseId, [firstCursor, nextCursor]));
  expect(readResidentBuildingNotices).toHaveBeenLastCalledWith(
    "resident-user",
    leaseId,
    undefined,
  );
  expect(screen.queryByRole("link", { name: "Back to latest" })).toBeNull();
});

it("fails closed when the lease is unavailable or invalid", async () => {
  readResidentBuildingNotices.mockResolvedValue({ outcome: "not_available" });
  await expect(loadPage()).rejects.toThrow("not found");
  await expect(loadPage("invalid-lease")).rejects.toThrow("not found");
  expect(readResidentBuildingNotices).toHaveBeenCalledTimes(1);
});
