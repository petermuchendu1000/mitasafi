import { render, screen } from "@testing-library/react";
import SignInHelpPage, { metadata } from "./page";

jest.mock("@/components/landing", () => ({
  Navbar: () => null,
  Footer: () => null,
}));

async function renderHelp(
  params: { issue?: string | string[]; redirectTo?: string | string[] } = {},
) {
  render(await SignInHelpPage({ searchParams: Promise.resolve(params) }));
}

it("shows phone and Google help without asking visitors to sign in", async () => {
  await renderHelp();
  expect(
    screen.getByRole("heading", { level: 1, name: "Sign-in help" }),
  ).toBeVisible();
  expect(
    screen.getByRole("heading", { name: "My text code hasn’t arrived" }),
  ).toBeVisible();
  expect(
    screen.getByRole("heading", { name: "My code is incorrect or expired" }),
  ).toBeVisible();
  expect(
    screen.getByRole("heading", { name: "I can’t use my phone number" }),
  ).toBeVisible();
  expect(
    screen.getByRole("heading", { name: "My sign-in didn’t finish" }),
  ).toBeVisible();
  expect(
    screen.getByRole("link", { name: "Recover your Google account" }),
  ).toHaveAttribute(
    "href",
    "https://support.google.com/accounts/answer/7682439",
  );
  expect(screen.getByRole("link", { name: "Contact support" })).toHaveAttribute(
    "href",
    "/contact?topic=support&issue=sign-in",
  );
  expect(screen.getByRole("link", { name: "Back to sign in" })).toHaveAttribute(
    "href",
    "/login",
  );
  expect(metadata.alternates?.canonical).toBe("/help/sign-in");
});

it("puts the matching help first and keeps the original safe destination", async () => {
  await renderHelp({
    issue: "callback",
    redirectTo: "/dashboard/rent/claim?property=mine",
  });
  expect(screen.getAllByRole("heading", { level: 2 })[0]).toHaveTextContent(
    "My sign-in didn’t finish",
  );
  const href = screen
    .getByRole("link", { name: "Back to sign in" })
    .getAttribute("href")!;
  const parsed = new URL(href, "https://example.invalid");
  expect(parsed.pathname).toBe("/login");
  expect(parsed.searchParams.get("redirectTo")).toBe(
    "/dashboard/rent/claim?property=mine",
  );
});

it("discards ambiguous issues and cross-site destinations", async () => {
  const blockedRedirectWarning = jest
    .spyOn(console, "warn")
    .mockImplementation(() => {});
  try {
    await renderHelp({
      issue: ["google", "lost-phone"],
      redirectTo: "https://example.invalid/",
    });
    expect(screen.getAllByRole("heading", { level: 2 })[0]).toHaveTextContent(
      "My text code hasn’t arrived",
    );
    expect(
      screen.getByRole("link", { name: "Back to sign in" }),
    ).toHaveAttribute("href", "/login");
  } finally {
    blockedRedirectWarning.mockRestore();
  }
});
