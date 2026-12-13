import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import ResidentMessagesPage from "./page";

const getUser = jest.fn();
const readConversation = jest.fn();
const renderConversation = jest.fn();

jest.mock("next/navigation", () => ({
  redirect: (path: string): never => {
    throw new Error(path);
  },
  notFound: (): never => {
    throw new Error("not found");
  },
}));
jest.mock("@/components/dashboard/services", () => ({
  CustomerDashboardShell: ({ children }: { children: ReactNode }) => children,
}));
jest.mock("@/components/tenant/LeaseConversation", () => ({
  LeaseConversation: (props: { canSend: boolean }) => {
    renderConversation(props);
    return <div>{props.canSend ? "Compose fixture" : "Read-only fixture"}</div>;
  },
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
jest.mock("@/lib/tenant/lease-messages", () => ({
  readLeaseConversation: (...args: unknown[]) => readConversation(...args),
}));

const leaseId = "4e42e27f-fcd2-4d19-b9d2-2ed44cb2180b";
const conversationPath = `/dashboard/rent/messages/${leaseId}`;
const beforeId = "50471597-832d-4fbd-90d2-51431628ac49";
const nextMessageId = "6de37f9f-63cd-4a50-9de6-e5419490ef88";
const conversation = {
  outcome: "ok",
  participant: "resident",
  buildingName: "Kilimani Heights",
  unitLabel: "A1",
  canSend: true,
  hasMessages: true,
  messages: [],
  nextMessageId,
};

function loadPage(before?: string | string[], id = leaseId) {
  return ResidentMessagesPage({
    params: Promise.resolve({ leaseId: id }),
    searchParams: Promise.resolve({ before }),
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  getUser.mockResolvedValue({ data: { user: { id: "linked-resident" } } });
  readConversation.mockResolvedValue(conversation);
});

it("loads the verified resident’s exact home conversation with its history cursor", async () => {
  render(await loadPage(beforeId.toUpperCase()));

  expect(readConversation).toHaveBeenCalledWith("linked-resident", leaseId, {
    before: beforeId,
  });
  expect(
    screen.getByRole("heading", { name: "Landlord messages" }),
  ).toBeVisible();
  expect(screen.getByText("Kilimani Heights · Unit A1")).toBeVisible();
  expect(screen.getByRole("link", { name: "Back to my home" })).toHaveAttribute(
    "href",
    `/dashboard/rent?lease=${leaseId}`,
  );
  expect(
    screen.getByRole("link", { name: "Report or follow up on a repair" }),
  ).toHaveAttribute("href", `/dashboard/rent?lease=${leaseId}&tab=repairs`);
  expect(renderConversation).toHaveBeenCalledWith(
    expect.objectContaining({
      leaseId,
      participant: "resident",
      canSend: true,
      conversationPath,
      nextMessageId,
      showBackToLatest: true,
    }),
  );
});

it("keeps recorded resident history visible when new messages are unavailable", async () => {
  readConversation.mockResolvedValue({ ...conversation, canSend: false });
  render(await loadPage());

  expect(screen.getByText("Read-only fixture")).toBeVisible();
  expect(screen.queryByText("Compose fixture")).toBeNull();
  expect(renderConversation).toHaveBeenCalledWith(
    expect.objectContaining({ canSend: false, hasMessages: true }),
  );
});

it("preserves the selected conversation and older page across sign-in", async () => {
  getUser.mockResolvedValue({ data: { user: null } });
  const destination = `${conversationPath}?before=${beforeId}`;

  await expect(loadPage(beforeId)).rejects.toThrow(
    `/login?redirectTo=${encodeURIComponent(destination)}`,
  );
  expect(readConversation).not.toHaveBeenCalled();
});

it("returns invalid and repeated cursors to the latest page", async () => {
  await loadPage("invalid-cursor");
  await loadPage([beforeId, nextMessageId]);
  expect(readConversation.mock.calls).toEqual([
    ["linked-resident", leaseId, { before: undefined }],
    ["linked-resident", leaseId, { before: undefined }],
  ]);
});

it("can retry an unavailable read without dropping the older page", async () => {
  readConversation.mockResolvedValue({ outcome: "error" });
  render(await loadPage(beforeId));

  expect(screen.getByRole("alert")).toHaveTextContent(
    "We couldn’t load landlord messages.",
  );
  const retry = screen
    .getByRole("button", { name: "Try again" })
    .closest("form");
  expect(retry).toHaveAttribute("action", conversationPath);
  expect(new FormData(retry ?? undefined).get("before")).toBe(beforeId);
  expect(renderConversation).not.toHaveBeenCalled();
});

it.each([
  { outcome: "not_available" },
  { ...conversation, participant: "owner" },
  { ...conversation, canSend: false, hasMessages: false },
])(
  "fails closed without current resident conversation access",
  async (result) => {
    readConversation.mockResolvedValue(result);
    await expect(loadPage()).rejects.toThrow("not found");
    expect(renderConversation).not.toHaveBeenCalled();
  },
);

it("does not read messages for a malformed lease ID", async () => {
  await expect(loadPage(undefined, "invalid-lease")).rejects.toThrow(
    "not found",
  );
  expect(readConversation).not.toHaveBeenCalled();
});
