import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { ProviderDashboardShell } from "../ProviderDashboardShell";
import type { ProviderSidebarProfile } from "../layout";

let mockPathname: string;
let desktopViewport: boolean;
let mediaChanges: EventTarget;

jest.mock("next/navigation", () => ({
  ...jest.requireActual("next/navigation"),
  usePathname: () => mockPathname,
  useRouter: () => ({ refresh: jest.fn() }),
}));
jest.mock("@/components/shared/NotificationCenter", () => ({
  NotificationCenter: () => null,
}));
jest.mock("../settings/actions", () => ({
  reactivateProviderAccount: jest.fn(),
}));

const profile: ProviderSidebarProfile = {
  providerId: "fixture-provider",
  name: "Juja Home Services",
  email: "test@example.test",
  avatarUrl: null,
  isVerified: true,
  verificationLevel: "phone",
  role: "service_provider",
  hasUnreadNotifications: false,
  unreadMessageCount: 3,
  isProfilePaused: false,
};

function dashboard(currentProfile = profile) {
  return (
    <ProviderDashboardShell profile={currentProfile}>
      <button type="button">Page action</button>
    </ProviderDashboardShell>
  );
}

function openMenu() {
  const trigger = screen.getByRole("button", { name: "Open menu" });
  trigger.focus();
  fireEvent.click(trigger);
  return {
    trigger,
    dialog: screen.getByRole("dialog", { name: "Provider menu" }),
  };
}

function resize(desktop: boolean) {
  desktopViewport = desktop;
  act(() => {
    mediaChanges.dispatchEvent(
      Object.assign(new Event("change"), { matches: desktop }),
    );
  });
}

beforeEach(() => {
  mockPathname = "/dashboard/provider/jobs";
  desktopViewport = false;
  mediaChanges = new EventTarget();
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: () => ({
      matches: desktopViewport,
      addEventListener: mediaChanges.addEventListener.bind(mediaChanges),
      removeEventListener: mediaChanges.removeEventListener.bind(mediaChanges),
    }),
  });

  // jsdom has no native top layer. Keep the stub limited to the lifecycle so
  // focus and scroll changes under test still come from the shell.
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
    this.dispatchEvent(new Event("close"));
  };
});

afterEach(() => {
  document.documentElement.style.overflow = "";
});

it("mounts mobile controls only while open and returns focus after closing", () => {
  const { container } = render(dashboard());
  const trigger = screen.getByRole("button", { name: "Open menu" });
  const closedDialog = container.querySelector("dialog");

  expect(trigger).toHaveAttribute("aria-expanded", "false");
  expect(trigger).toHaveAttribute("aria-haspopup", "dialog");
  expect(trigger).toHaveAttribute("aria-controls", closedDialog?.id);
  expect(closedDialog).not.toHaveAttribute("open");
  expect(closedDialog?.querySelector("nav")).toBeNull();
  // The sidebar is always on screen, so a close button there would be a
  // focusable control that does nothing.
  expect(screen.queryByRole("button", { name: "Close menu" })).toBeNull();

  document.documentElement.style.overflow = "auto";
  const { dialog } = openMenu();
  const close = within(dialog).getByRole("button", { name: "Close menu" });
  expect(close).toHaveFocus();
  expect(trigger).toHaveAttribute("aria-expanded", "true");
  expect(document.documentElement.style.overflow).toBe("hidden");
  fireEvent.click(close);

  expect(dialog).not.toHaveAttribute("open");
  expect(trigger).toHaveAttribute("aria-expanded", "false");
  expect(trigger).toHaveFocus();
  expect(document.documentElement.style.overflow).toBe("auto");
});

it("dismisses on the backdrop and Escape without treating drawer content as backdrop", () => {
  render(dashboard());
  const { dialog, trigger } = openMenu();
  fireEvent.click(within(dialog).getByRole("navigation"));
  expect(dialog).toHaveAttribute("open");
  fireEvent.click(dialog);
  expect(trigger).toHaveFocus();
  expect(dialog).not.toHaveAttribute("open");

  openMenu();
  const cancel = new Event("cancel", { cancelable: true });
  expect(fireEvent(dialog, cancel)).toBe(false);
  expect(dialog).not.toHaveAttribute("open");
  expect(trigger).toHaveFocus();
});

it("moves focus to the desktop current link and back to the mobile trigger across the breakpoint", () => {
  const { container } = render(dashboard());
  const { dialog, trigger } = openMenu();
  const sidebar = container.querySelector("aside")!;
  const desktopJobs = within(sidebar).getByRole("link", { name: "Jobs" });
  resize(true);

  expect(dialog).not.toHaveAttribute("open");
  expect(desktopJobs).toHaveFocus();
  expect(document.documentElement.style.overflow).toBe("");

  resize(false);
  expect(trigger).toHaveFocus();
  expect(trigger).toHaveAttribute("aria-expanded", "false");
});

it("marks exact and parent destinations and dismisses the drawer on a route change", () => {
  const { rerender } = render(dashboard());
  const { dialog, trigger } = openMenu();
  const drawer = within(dialog);
  expect(drawer.getByRole("link", { name: "Jobs" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  const messages = drawer.getByRole("link", { name: /messages.*3 unread/i });
  expect(messages).toHaveAttribute("href", "/dashboard/provider/messages");
  // The count is spelled out once. The digit beside it is decoration, so it
  // must not be read out a second time.
  expect(within(messages).getByText("3")).toHaveAttribute(
    "aria-hidden",
    "true",
  );
  expect(drawer.getByRole("link", { name: "Dashboard" })).not.toHaveAttribute(
    "aria-current",
  );

  mockPathname = "/dashboard/provider/jobs/sample";
  rerender(dashboard());
  expect(dialog).not.toHaveAttribute("open");
  expect(trigger).toHaveFocus();
  openMenu();
  expect(drawer.getByRole("link", { name: "Jobs" })).toHaveAttribute(
    "aria-current",
    "location",
  );

  mockPathname = "/dashboard/provider/jobs-archive";
  rerender(dashboard());
  openMenu();
  expect(drawer.getByRole("link", { name: "Jobs" })).not.toHaveAttribute(
    "aria-current",
  );
});

it("returns focus within the drawer when escaping account actions", () => {
  render(dashboard());
  const { dialog } = openMenu();
  const drawer = within(dialog);
  const account = drawer.getByRole("button", { name: /Juja Home Services/ });
  expect(drawer.queryByRole("link", { name: "Account Settings" })).toBeNull();

  fireEvent.click(account);
  const settings = drawer.getByRole("link", { name: "Account Settings" });
  expect(account).toHaveAttribute("aria-expanded", "true");
  expect(settings).toHaveAttribute("href", "/dashboard/provider/settings");
  settings.focus();
  expect(fireEvent.keyDown(settings, { key: "Escape" })).toBe(false);

  expect(dialog).toHaveAttribute("open");
  expect(account).toHaveAttribute("aria-expanded", "false");
  expect(account).toHaveFocus();
  expect(drawer.queryByRole("link", { name: "Account Settings" })).toBeNull();
});

it("preserves the open drawer through a data refresh and restores page scrolling on unmount", () => {
  const { rerender, unmount } = render(dashboard());
  const { dialog } = openMenu();
  rerender(dashboard({ ...profile, unreadMessageCount: 4 }));

  expect(dialog).toHaveAttribute("open");
  expect(
    within(dialog).getByRole("link", { name: /messages.*4 unread/i }),
  ).toHaveAttribute("href", "/dashboard/provider/messages");
  unmount();
  expect(document.documentElement.style.overflow).toBe("");
});
