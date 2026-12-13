import { fireEvent, render, screen, within } from "@testing-library/react";
import { useNotifications, type Notification } from "@/hooks/useNotifications";
import { NotificationsPageClient } from "./NotificationsPageClient";

jest.mock("@/hooks/useNotifications", () => ({ useNotifications: jest.fn() }));

const repairId = "174a37b1-79c2-4f24-9358-c001abaee680";
const leaseId = "68f25dd4-aeb7-4150-aa48-afada3b0efd5";
const repairHref = `/dashboard/rent?lease=${leaseId}&tab=repairs&repair=${repairId}#repair-${repairId}`;

const notification: Notification = {
  id: "repair-notice",
  user_id: "linked-renter",
  type: "maintenance_update",
  title: "Your repair was marked complete",
  message: "Open My Home for the latest repair status.",
  entity_type: "maintenance",
  entity_id: repairId,
  action_url: repairHref,
  metadata: { event: "staff_repair_updated" },
  read_at: null,
  created_at: "2026-12-12T09:00:00Z",
  expires_at: null,
};
const markAsRead = jest.fn();
const deleteNotification = jest.fn();

function setup(notifications: Notification[]) {
  jest.mocked(useNotifications).mockReturnValue({
    notifications,
    unreadCount: notifications.filter(({ read_at }) => read_at === null).length,
    isLoading: false,
    isConnected: true,
    connectionStatus: "connected",
    latestNotification: null,
    error: null,
    refresh: jest.fn(),
    markAsRead,
    deleteNotification,
    markAllAsRead: jest.fn(),
  });
  render(<NotificationsPageClient initialNotifications={notifications} />);
}

beforeEach(() => jest.clearAllMocks());

it("keeps the exact repair destination and exposes independent notification buttons", () => {
  setup([notification]);
  const notice = screen.getByRole("listitem");
  const link = within(notice).getByRole("link", {
    name: /repair was marked complete/i,
  });
  expect(link).toHaveAttribute("href", repairHref);
  expect(within(link).queryByRole("button")).toBeNull();
  fireEvent.click(within(notice).getByRole("button", { name: "Mark as read" }));
  fireEvent.click(
    within(notice).getByRole("button", { name: "Delete notification" }),
  );
  expect(markAsRead).toHaveBeenCalledWith(notification.id);
  expect(deleteNotification).toHaveBeenCalledWith(notification.id);
});

it("opens the exact rental application from an applicant decision", () => {
  const applicationId = "2ee7dc47-0496-4c93-b7ed-e03a8ca43638";
  const href = `/dashboard/applications?application=${applicationId}`;
  setup([{
    ...notification,
    id: "application-decision",
    type: "application_update",
    title: "Your rental application was approved",
    message: "Open your application to see the latest status and next steps.",
    entity_type: "application",
    entity_id: applicationId,
    action_url: href,
    metadata: {},
  }]);

  expect(within(screen.getByRole("main")).getByRole("link", {
    name: /rental application was approved/i,
  })).toHaveAttribute("href", href);
});

it("retains legacy destinations and keeps link-free notices actionable", () => {
  const inquiry: Notification = {
    ...notification,
    id: "inquiry-notice",
    type: "new_inquiry",
    title: "New listing enquiry",
    entity_type: "inquiry",
    entity_id: "listing-enquiry",
    action_url: null,
    read_at: "2026-12-12T10:00:00Z",
  };
  setup([inquiry, { ...notification, action_url: null }]);
  expect(
    screen.getByRole("link", { name: /new listing enquiry/i }),
  ).toHaveAttribute("href", "/dashboard/inquiries?highlight=listing-enquiry");
  fireEvent.click(screen.getByRole("button", { name: "Unread" }));
  expect(
    screen.getByRole("button", { name: "Unread", pressed: true }),
  ).toBeVisible();
  expect(screen.queryByRole("link")).toBeNull();
  expect(screen.getByRole("button", { name: "Mark as read" })).toBeVisible();
});
