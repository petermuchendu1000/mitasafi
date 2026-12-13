import { render, screen, within } from "@testing-library/react";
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
    expect(nav.getByRole("link", { name: "Payouts" }).nextElementSibling).toBe(
      review,
    );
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
