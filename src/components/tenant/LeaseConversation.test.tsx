import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { sendLeaseMessage } from "@/app/dashboard/rent/messages/actions";
import type { LeaseMessage } from "@/lib/tenant/lease-messages";
import { LeaseConversation } from "./LeaseConversation";

jest.mock("@/app/dashboard/rent/messages/actions", () => ({
  sendLeaseMessage: jest.fn(),
}));

const leaseId = "35aade98-102e-42ed-93bd-b068d2c31d80";
const newerId = "2b5e3056-bf3c-46e2-a179-c7e02e631e36";
const olderId = "3414bdff-888e-43f9-aaa4-f46c61e18e4c";
const requestKey = "e5b0bbeb-414c-4cab-bc9a-f45cc524be81";
const conversationPath = `/dashboard/rent/messages/${leaseId}`;
const messages: LeaseMessage[] = [
  {
    id: newerId,
    body: "<b>Thank you</b>",
    sender: "resident",
    sentAt: "2026-12-14T00:00:00Z",
  },
  {
    id: olderId,
    body: "Parking bay 12 is available.\nPlease use the east gate.",
    sender: "owner",
    sentAt: "2026-12-13T22:00:00Z",
  },
];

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
beforeEach(() => jest.clearAllMocks());

function showConversation(
  options: Partial<React.ComponentProps<typeof LeaseConversation>> = {},
) {
  return render(
    <LeaseConversation
      leaseId={leaseId}
      participant="resident"
      canSend
      hasMessages
      messages={messages}
      nextMessageId={olderId}
      conversationPath={conversationPath}
      {...options}
    />,
  );
}

test("reads the newest-first server page chronologically with role labels, local time and private cursors", () => {
  showConversation({ showBackToLatest: true });
  const [first, second] = screen.getAllByRole("listitem");
  expect(within(first).getByText("Landlord")).toBeVisible();
  expect(within(first).getByText(/01:00 EAT/)).toHaveAttribute(
    "datetime",
    messages[1].sentAt,
  );
  expect(within(second).getByText("You")).toBeVisible();
  expect(within(second).getByText("<b>Thank you</b>")).toBeVisible();
  expect(second.querySelector("b")).toBeNull();
  expect(screen.getByRole("link", { name: "Older messages" })).toHaveAttribute(
    "href",
    `${conversationPath}?before=${olderId}`,
  );
  expect(
    screen.getByRole("link", { name: "Back to latest messages" }),
  ).toHaveAttribute("href", conversationPath);
});

test("shows retained history with no form after opt out", () => {
  showConversation({ canSend: false, participant: "owner" });
  expect(
    screen.getByRole("heading", { name: "Read-only conversation" }),
  ).toBeVisible();
  expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  expect(screen.getByText("Resident")).toBeVisible();
  expect(screen.getByText("You")).toBeVisible();
});

test("keeps the exact submitted request for retry after an uncertain response", async () => {
  let finish: (
    result: Awaited<ReturnType<typeof sendLeaseMessage>>,
  ) => void = () => undefined;
  jest
    .mocked(sendLeaseMessage)
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    )
    .mockResolvedValueOnce({ outcome: "existing", messageId: newerId });
  showConversation({ showBackToLatest: true });
  const textbox = screen.getByRole("textbox", { name: "Message" });
  const form = screen.getByRole("form", { name: "Send a message" });
  fireEvent.change(textbox, { target: { value: "   Is the copy ready?  " } });
  fireEvent.submit(form);
  fireEvent.submit(form);
  expect(sendLeaseMessage).toHaveBeenCalledTimes(1);
  expect(textbox).toHaveAttribute("readonly");
  expect(screen.getByRole("button", { name: "Sending…" })).toBeDisabled();

  await act(async () => finish({ outcome: "error" }));
  expect(screen.getByRole("alert")).toHaveFocus();
  expect(textbox).toHaveValue("   Is the copy ready?  ");
  expect(textbox).toHaveAttribute("readonly");

  fireEvent.click(screen.getByRole("button", { name: "Retry send" }));
  const receipt = await screen.findByRole("status");
  expect(sendLeaseMessage).toHaveBeenNthCalledWith(1, leaseId, {
    body: "Is the copy ready?",
    requestKey,
  });
  expect(sendLeaseMessage).toHaveBeenNthCalledWith(2, leaseId, {
    body: "Is the copy ready?",
    requestKey,
  });
  expect(receipt).toHaveTextContent("This message was already sent.");
  expect(receipt).toHaveFocus();
  expect(textbox).toHaveValue("");
  expect(textbox).not.toHaveAttribute("readonly");
  expect(
    screen.getByRole("link", { name: "View latest messages" }),
  ).toHaveAttribute("href", conversationPath);
});

test("validates the same code point limit as the send action", async () => {
  jest
    .mocked(sendLeaseMessage)
    .mockResolvedValueOnce({ outcome: "sent", messageId: newerId });
  showConversation({ messages: [], hasMessages: false });
  expect(screen.getByText("No messages yet.")).toBeVisible();
  const textbox = screen.getByRole("textbox", { name: "Message" });
  const form = screen.getByRole("form", { name: "Send a message" });
  const body = "😀".repeat(2_000);
  fireEvent.change(textbox, { target: { value: `${body}x` } });
  fireEvent.submit(form);
  expect(screen.getByRole("alert")).toHaveTextContent("2,000 characters");
  expect(sendLeaseMessage).not.toHaveBeenCalled();
  fireEvent.change(textbox, { target: { value: body } });
  fireEvent.submit(form);
  expect(await screen.findByRole("status")).toHaveTextContent("Message sent.");
  expect(sendLeaseMessage).toHaveBeenCalledWith(leaseId, { requestKey, body });
});
