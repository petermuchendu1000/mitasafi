import { act, fireEvent, render, screen, within } from "@testing-library/react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { AdminShell } from "./AdminShell";

jest.mock("next/navigation", () => ({ usePathname: jest.fn() }));
jest.mock("next/link", () => ({
  __esModule: true,
  default: jest.fn((props: React.ComponentProps<typeof Link>) => {
    const ActualLink =
      jest.requireActual<typeof import("next/link")>("next/link").default;
    return <ActualLink {...props} />;
  }),
}));

const reviewPath = "/admin/deposit-refund-evidence";
const desktopMedia = new EventTarget();

beforeAll(() => {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: jest.fn(() => desktopMedia),
  });
  Object.defineProperties(HTMLDialogElement.prototype, {
    showModal: {
      configurable: true,
      value(this: HTMLDialogElement) {
        this.setAttribute("open", "");
      },
    },
    close: {
      configurable: true,
      value(this: HTMLDialogElement) {
        this.removeAttribute("open");
        this.dispatchEvent(new Event("close"));
      },
    },
  });
});

function shell(pathname = "/admin") {
  jest.mocked(usePathname).mockReturnValue(pathname);
  return (
    <AdminShell adminName="Workspace Admin" adminEmail="admin@example.test">
      <h1>Admin page</h1>
    </AdminShell>
  );
}

it("links to the social publishing queue and marks nested editor routes", () => {
  jest.mocked(usePathname).mockReturnValue("/admin/social-posts/new");
  render(
    <AdminShell adminName="Admin" adminEmail="admin@example.test">
      <h1>Admin page</h1>
    </AdminShell>,
  );
  const posts = within(
    screen.getByRole("navigation", { name: "Admin" }),
  ).getByRole("link", { name: "Social posts" });
  expect(posts).toHaveAttribute("href", "/admin/social-posts");
  expect(posts).toHaveAttribute("aria-current", "location");
});

it.each([
  { pathname: "/admin/payouts", current: null },
  { pathname: reviewPath, current: "page" },
  {
    pathname: reviewPath + "/cases/c9788bce-5c10-48f1-98da-cafda29cf48f",
    current: "location",
  },
])(
  "links directly to refund review from $pathname and marks the current destination",
  ({ pathname, current }) => {
    jest.mocked(usePathname).mockReturnValue(pathname);
    jest.mocked(Link).mockClear();
    render(
      <AdminShell adminName="Admin" adminEmail="admin@example.test">
        <h1>Admin page</h1>
      </AdminShell>,
    );

    const nav = within(screen.getByRole("navigation", { name: "Admin" }));
    const review = nav.getByRole("link", { name: /Deposit refund review/ });
    expect(review).toHaveAttribute("href", reviewPath);
    const finance = within(review.closest("ul")!);
    expect(
      finance.getAllByRole("link").map((link) => link.textContent),
    ).toEqual(["Payments", "Payouts", "Deposit refund review"]);
    expect(review.getAttribute("aria-current")).toBe(current);
    expect(jest.mocked(Link).mock.calls.map(([props]) => props)).toContainEqual(
      expect.objectContaining({ href: reviewPath, prefetch: false }),
    );
  },
);

it.each([
  { pathname: "/admin/users", current: "page" },
  {
    pathname: "/admin/users/c9788bce-5c10-48f1-98da-cafda29cf48f",
    current: "location",
  },
  { pathname: "/admin/providers", current: null },
])("links to the user directory from $pathname", ({ pathname, current }) => {
  jest.mocked(usePathname).mockReturnValue(pathname);
  jest.mocked(Link).mockClear();
  render(
    <AdminShell adminName="Admin" adminEmail="admin@example.test">
      <h1>Admin page</h1>
    </AdminShell>,
  );

  const nav = within(screen.getByRole("navigation", { name: "Admin" }));
  const users = nav.getByRole("link", { name: "Users" });
  expect(users).toHaveAttribute("href", "/admin/users");
  expect(users.getAttribute("aria-current")).toBe(current);
  expect(nav.getByRole("link", { name: "Providers" })).toHaveAttribute(
    "href",
    "/admin/providers",
  );
  expect(jest.mocked(Link).mock.calls.map(([props]) => props)).toContainEqual(
    expect.objectContaining({ href: "/admin/users", prefetch: false }),
  );
});

it("treats a destination as current only on its own path segments", () => {
  // "/admin/payouts-archive" starts with "/admin/payouts" but is not inside
  // it. Matching the bare prefix would light up the wrong finance entry and
  // name the wrong section in the breadcrumb, which is the one thing the
  // sidebar is there to get right.
  render(shell("/admin/payouts-archive"));
  const nav = within(screen.getByRole("navigation", { name: "Admin" }));
  expect(
    nav.getByRole("link", { name: "Payouts" }).getAttribute("aria-current"),
  ).toBeNull();
  const breadcrumb = within(
    screen.getByRole("navigation", { name: "Breadcrumb" }),
  );
  expect(breadcrumb.queryByText("Payouts")).toBeNull();
  expect(breadcrumb.getByRole("link", { name: "Admin" })).toBeVisible();
});

it("provides a skip target, account controls and a breadcrumb for the active admin area", () => {
  render(shell("/admin/users/synthetic-account"));
  const skip = screen.getByRole("link", { name: "Skip to content" });
  const main = screen.getByRole("main");
  expect(skip).toHaveAttribute("href", `#${main.id}`);
  expect(main).toHaveAttribute("tabindex", "-1");
  const breadcrumb = within(
    screen.getByRole("navigation", { name: "Breadcrumb" }),
  );
  expect(breadcrumb.getByRole("link", { name: "Admin" })).toHaveAttribute(
    "href",
    "/admin",
  );
  expect(breadcrumb.getByText("Users")).toHaveAttribute(
    "aria-current",
    "location",
  );
  const utility = within(screen.getByRole("banner"));
  expect(utility.getByText("admin@example.test")).toBeVisible();
  // Sign out has to submit, not link. Next prefetches links in the viewport
  // with a GET, and a GET to /auth/signout ends the session, so a link here
  // signed the admin out as soon as the shell rendered.
  const signOut = utility.getByRole("button", { name: "Sign out" });
  expect(signOut).toHaveAttribute("type", "submit");
  expect(signOut.closest("form")).toHaveAttribute("action", "/auth/signout");
  expect(signOut.closest("form")).toHaveAttribute("method", "post");
  expect(utility.queryByRole("link", { name: "Sign out" })).toBeNull();
});

it("opens a labelled navigation dialog with every destination and restores focus on Escape or Close", () => {
  render(shell("/admin/social-posts/new"));
  const open = screen.getByRole("button", { name: "Open admin navigation" });
  const desktop = within(screen.getByRole("navigation", { name: "Admin" }));
  const hrefs = desktop
    .getAllByRole("link")
    .map((link) => link.getAttribute("href"));
  expect(hrefs).toHaveLength(17);
  expect(open).toHaveAttribute("aria-expanded", "false");
  expect(screen.queryByRole("dialog")).toBeNull();

  fireEvent.click(open);
  const dialog = screen.getByRole("dialog", { name: "Admin navigation" });
  expect(open).toHaveAttribute("aria-expanded", "true");
  expect(open).toHaveAttribute("aria-controls", dialog.id);
  const drawer = within(dialog);
  const mobile = within(drawer.getByRole("navigation", { name: "Admin" }));
  expect(
    mobile.getAllByRole("link").map((link) => link.getAttribute("href")),
  ).toEqual(hrefs);
  expect(mobile.getByRole("link", { name: "Social posts" })).toHaveAttribute(
    "aria-current",
    "location",
  );
  const drawerSignOut = drawer.getByRole("button", { name: "Sign out" });
  expect(drawerSignOut.closest("form")).toHaveAttribute(
    "action",
    "/auth/signout",
  );
  expect(drawerSignOut.closest("form")).toHaveAttribute("method", "post");
  expect(drawer.queryByRole("link", { name: "Sign out" })).toBeNull();
  const close = drawer.getByRole("button", { name: "Close admin navigation" });
  expect(close).toHaveFocus();

  fireEvent(dialog, new Event("cancel", { cancelable: true }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(open).toHaveAttribute("aria-expanded", "false");
  expect(open).toHaveFocus();

  fireEvent.click(open);
  fireEvent.click(close);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(open).toHaveFocus();
});

it("moves focus to the main workspace on mobile navigation or a desktop resize", () => {
  render(shell());
  const open = screen.getByRole("button", { name: "Open admin navigation" });
  const main = screen.getByRole("main");
  fireEvent.click(open);
  const users = within(screen.getByRole("dialog")).getByRole("link", {
    name: "Users",
  });
  users.addEventListener("click", (event) => event.preventDefault(), {
    once: true,
  });
  fireEvent.click(users);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(main).toHaveFocus();

  fireEvent.click(open);
  act(() =>
    desktopMedia.dispatchEvent(
      Object.assign(new Event("change"), { matches: true }),
    ),
  );
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(main).toHaveFocus();
});
