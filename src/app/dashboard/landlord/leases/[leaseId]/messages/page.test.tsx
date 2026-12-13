import { render, screen } from "@testing-library/react";
import { getCachedRoles, getCachedUser } from "@/lib/cache/queries";
import { readLeaseConversation } from "@/lib/tenant/lease-messages";
import OwnerLeaseMessagesPage from "./page";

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
jest.mock("@/lib/tenant/lease-messages", () => ({
  readLeaseConversation: jest.fn(),
}));
jest.mock("@/app/dashboard/rent/messages/actions", () => ({
  sendLeaseMessage: jest.fn(),
}));

const leaseId = "541b1133-551a-4e8e-92af-ba3008a3d846";
const ownerId = "03a9e1cd-64f0-47f3-9f4d-f381118aafd7";
const cursor = "21f01d32-5481-4e27-b081-d95fe968a2e6";
const path = `/dashboard/landlord/leases/${leaseId}/messages`;
const history = {
  outcome: "ok",
  participant: "owner",
  buildingName: "Acacia Court",
  unitLabel: "B4",
  canSend: false,
  hasMessages: true,
  messages: [
    {
      id: cursor,
      body: "There’s a spare key at the office.",
      sender: "owner",
      sentAt: "2026-12-14T00:00:00Z",
    },
  ],
  nextMessageId: null,
} as const;

function account(user: { id: string; is_anonymous?: boolean } | null) {
  jest
    .mocked(getCachedUser)
    .mockResolvedValue({ user, error: null } as Awaited<
      ReturnType<typeof getCachedUser>
    >);
}

beforeEach(() => {
  jest.resetAllMocks();
  account({ id: ownerId });
  jest.mocked(getCachedRoles).mockResolvedValue({
    roles: [{ role: "landlord", isVerified: true }],
    error: null,
  });
});

function getPage(id = leaseId, before?: string | string[]) {
  return OwnerLeaseMessagesPage({
    params: Promise.resolve({ leaseId: id }),
    searchParams: Promise.resolve({ before }),
  });
}

test("passes only authenticated landlord ID, exact lease and a canonical cursor to the protected reader", async () => {
  jest
    .mocked(readLeaseConversation)
    .mockResolvedValue({ ...history, messages: [...history.messages] });
  render(await getPage(leaseId.toUpperCase(), cursor.toUpperCase()));
  expect(readLeaseConversation).toHaveBeenCalledWith(ownerId, leaseId, {
    before: cursor,
  });
  expect(screen.getByRole("heading", { name: "Lease messages" })).toBeVisible();
  expect(screen.getByText("Acacia Court · Unit B4")).toBeVisible();
  expect(screen.getByText("There’s a spare key at the office.")).toBeVisible();
  expect(screen.getByRole("link", { name: "Open Settings" })).toHaveAttribute(
    "href",
    "/dashboard/landlord/settings",
  );
  expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
});

test.each([null, { id: ownerId, is_anonymous: true }])(
  "continues sign-in to the canonical exact conversation without reading it for %j",
  async (user) => {
    account(user);
    await expect(getPage(leaseId, cursor)).rejects.toThrow(
      `/login?redirectTo=${encodeURIComponent(`${path}?before=${cursor}`)}`,
    );
    expect(getCachedRoles).not.toHaveBeenCalled();
    expect(readLeaseConversation).not.toHaveBeenCalled();
  },
);

test("rejects an invalid lease and denies a signed-in account without landlord role before reading", async () => {
  await expect(getPage("unknown-lease")).rejects.toThrow("not found");
  expect(getCachedUser).not.toHaveBeenCalled();
  jest.mocked(getCachedRoles).mockResolvedValue({ roles: [], error: null });
  await expect(getPage()).rejects.toThrow("/dashboard");
  expect(readLeaseConversation).not.toHaveBeenCalled();
});

test("does not disclose unavailable leases or a resident's conversation in the owner portal", async () => {
  jest
    .mocked(readLeaseConversation)
    .mockResolvedValueOnce({ outcome: "not_available" })
    .mockResolvedValueOnce({
      ...history,
      participant: "resident",
      messages: [...history.messages],
    });
  await expect(getPage(leaseId, [cursor, "other"])).rejects.toThrow(
    "not found",
  );
  expect(readLeaseConversation).toHaveBeenNthCalledWith(1, ownerId, leaseId, {
    before: null,
  });
  await expect(getPage()).rejects.toThrow("not found");
});

test("offers a retry on the same cursor without rendering payload from a failed read", async () => {
  jest.mocked(readLeaseConversation).mockResolvedValue({ outcome: "error" });
  render(await getPage(leaseId, cursor));
  expect(screen.getByRole("alert")).toHaveTextContent(
    "We couldn’t load this conversation.",
  );
  expect(screen.getByRole("link", { name: "Try again" })).toHaveAttribute(
    "href",
    `${path}?before=${cursor}`,
  );
  expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
});
