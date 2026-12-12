import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import PropertyTeamClaimPage from "./page";
import { claimPropertyTeamInvite } from "./actions";

const getUser = jest.fn();
const code = "0123456789ABCDEF0123456789ABCDEF";

jest.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser } }),
}));
jest.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(path);
  },
}));
jest.mock("./actions", () => ({
  claimPropertyTeamInvite: jest.fn(),
  switchPropertyTeamClaimAccount: jest.fn(),
}));

beforeEach(() => {
  jest.clearAllMocks();
  getUser.mockResolvedValue({
    data: {
      user: {
        phone: "254799123456",
        phone_confirmed_at: "2026-12-12T09:00:00Z",
      },
    },
    error: null,
  });
});

it("redirects anonymous visitors to sign-in with the exact continuation", async () => {
  getUser.mockResolvedValue({ data: { user: null }, error: null });
  await expect(PropertyTeamClaimPage()).rejects.toThrow(
    "/login?redirectTo=%2Fdashboard%2Fteam%2Fclaim",
  );
});

it("shows only the end of the signed-in verified phone", async () => {
  render(await PropertyTeamClaimPage());
  expect(
    screen.getByRole("heading", { name: "Accept team invitation", level: 1 }),
  ).toBeVisible();
  expect(screen.getByText("3456")).toBeVisible();
  expect(screen.queryByText(/254799/)).toBeNull();
  expect(screen.getByRole("link", { name: "Property team" })).toHaveAttribute(
    "href",
    "/dashboard/team",
  );
  expect(
    screen.getByRole("button", { name: "Sign in with a different phone" }),
  ).toBeVisible();
});

it("gives account recovery guidance when the account has no confirmed phone", async () => {
  getUser.mockResolvedValue({
    data: { user: { phone: "254799123456" } },
    error: null,
  });
  render(await PropertyTeamClaimPage());
  expect(
    screen.getByText("Use the phone number your landlord invited."),
  ).toBeVisible();
  expect(screen.queryByText("3456")).toBeNull();
});

it("keeps a code available after a retryable reply and focuses the success heading", async () => {
  const href =
    "/dashboard/team?assignment=e0066fbc-41cd-4f6a-9609-de8cea14a5e6";
  jest
    .mocked(claimPropertyTeamInvite)
    .mockResolvedValueOnce({ status: "unavailable" })
    .mockResolvedValueOnce({ status: "linked", href });
  render(await PropertyTeamClaimPage());
  const input = screen.getByRole("textbox", { name: "Invite code" });
  const submit = screen.getByRole("button", { name: "Accept invitation" });
  fireEvent.change(input, { target: { value: code } });
  fireEvent.submit(submit.closest("form")!);
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Try again in a moment.",
  );
  expect(input).toHaveValue(code);
  expect(input).toHaveAccessibleDescription(
    "We couldn’t check your code right now. Try again in a moment.",
  );

  fireEvent.submit(submit.closest("form")!);
  const heading = await screen.findByRole("heading", {
    name: "You’re on the team",
  });
  await waitFor(() => expect(heading).toHaveFocus());
  expect(
    screen.getByRole("link", { name: "Open team workspace" }),
  ).toHaveAttribute("href", href);
  expect(screen.queryByRole("textbox", { name: "Invite code" })).toBeNull();
  expect(screen.queryByText(code)).toBeNull();
});
