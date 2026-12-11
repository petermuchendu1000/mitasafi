import { fireEvent, render, screen } from "@testing-library/react";
import { NotificationsPageClient } from "@/app/dashboard/notifications/NotificationsPageClient";
import { useNotifications as useBellNotifications } from "@/hooks";
import { useNotifications, type Notification } from "@/hooks/useNotifications";
import { NotificationCenter } from "../NotificationCenter";

jest.mock("@/hooks", () => ({ useNotifications: jest.fn() }));
jest.mock("@/hooks/useNotifications", () => ({ useNotifications: jest.fn() }));

const statement = "6afe86f3-f1b9-4170-94fa-bc350aefd9bb";
const title = "Refund transfer returned";
const roles = [
  {
    role: "landlord",
    path: "/dashboard/landlord/rent/deposits/refunds",
    message:
      "The transfer came back to your payout wallet. Open the refund to review another attempt.",
  },
  {
    role: "renter",
    path: "/dashboard/rent/deposits/refunds",
    message:
      "The transfer came back before it reached you. Your refund is still due.",
  },
] as const;

function returnedNotice(role: (typeof roles)[number]): Notification {
  return {
    id: "f70ccaa1-43de-4583-ac9e-96b99c690916",
    user_id: "b92d57c0-c9de-4a91-a8da-c94d3f5fbbee",
    type: "system",
    title,
    message: role.message,
    entity_type: "lease",
    entity_id: "a07cf34c-77bf-4235-ad66-e0690e4cdeac",
    action_url: `${role.path}?statement=${statement}`,
    metadata: {
      event: "lease_refund_payment_returned",
      statement_id: statement,
    },
    read_at: null,
    created_at: "2026-12-11T10:00:00Z",
    expires_at: null,
  };
}

function configureInbox(notification: Notification) {
  const markAsRead = jest.fn().mockResolvedValue(undefined);
  const inbox: ReturnType<typeof useNotifications> = {
    notifications: [notification],
    unreadCount: 1,
    latestNotification: null,
    isLoading: false,
    isConnected: true,
    connectionStatus: "connected",
    error: null,
    markAsRead,
    markAllAsRead: jest.fn(),
    deleteNotification: jest.fn(),
    refresh: jest.fn(),
  };
  jest.mocked(useBellNotifications).mockReturnValue(inbox);
  jest.mocked(useNotifications).mockReturnValue(inbox);
  return markAsRead;
}

test.each(roles)(
  "links the $role’s inbox notice to the private refund statement",
  (role) => {
    const notification = returnedNotice(role);
    const markAsRead = configureInbox(notification);

    render(
      <div onClick={(event) => event.preventDefault()}>
        <NotificationsPageClient initialNotifications={[notification]} />
      </div>,
    );

    const link = screen.getByRole("link", { name: /Refund transfer returned/ });
    expect(link).toHaveTextContent(role.message);
    expect(link).toHaveAttribute("href", `${role.path}?statement=${statement}`);
    fireEvent.click(link);
    expect(markAsRead).toHaveBeenCalledWith(notification.id);
  },
);

test.each(roles)(
  "links the $role’s bell notice to the private refund statement",
  (role) => {
    const notification = returnedNotice(role);
    const markAsRead = configureInbox(notification);

    render(
      <div onClick={(event) => event.preventDefault()}>
        <NotificationCenter />
      </div>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Notifications" }));
    const link = screen.getByRole("link", { name: /Refund transfer returned/ });
    expect(link).toHaveTextContent(role.message);
    expect(link).toHaveAttribute("href", `${role.path}?statement=${statement}`);
    fireEvent.click(link);
    expect(markAsRead).toHaveBeenCalledWith(notification.id);
    expect(link).not.toBeInTheDocument();
  },
);
