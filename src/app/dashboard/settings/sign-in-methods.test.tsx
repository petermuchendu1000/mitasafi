import type { ReactNode } from "react";
import { render, screen, within } from "@testing-library/react";
import { getCachedUser } from "@/lib/cache/queries";
import CustomerSettingsPage from "./page";

jest.mock("@/lib/cache/queries", () => ({ getCachedUser: jest.fn() }));
jest.mock("@/lib/erasure/request", () => ({
  getAccountErasureRequest: jest.fn().mockResolvedValue(null),
}));
jest.mock("@/lib/feature-flags/account-data-export", () => ({
  isAccountDataExportEnabled: jest.fn().mockResolvedValue(false),
}));
jest.mock("@/lib/services/dashboard", () => ({
  getCustomerUnreadMessageCount: jest.fn().mockResolvedValue(0),
  getCustomerProfile: jest.fn().mockResolvedValue({
    profile: { full_name: "Renter", phone: "+254712000888" },
  }),
}));
jest.mock("@/components/dashboard/services", () => ({
  CustomerDashboardShell: ({ children }: { children: ReactNode }) => (
    <>{children}</>
  ),
}));
jest.mock("@/components/dashboard/AccountClosureControl", () => ({
  AccountClosureControl: () => null,
}));
jest.mock("@/components/ui", () => ({
  useToast: () => ({ success: jest.fn(), error: jest.fn() }),
}));
jest.mock("./actions", () => ({
  getCustomerNotificationPreferences: jest.fn().mockResolvedValue({
    email_notifications: true,
    sms_notifications: true,
    push_notifications: false,
  }),
}));

type User = NonNullable<Awaited<ReturnType<typeof getCachedUser>>["user"]>;

async function showSettings(fields: Partial<User>) {
  const user: User = {
    id: "user-1",
    aud: "authenticated",
    created_at: "2026-12-01T00:00:00Z",
    app_metadata: {},
    user_metadata: {},
    ...fields,
  };
  jest.mocked(getCachedUser).mockResolvedValue({ user, error: null });
  render(await CustomerSettingsPage());
  return within(screen.getByRole("region", { name: "Sign-in methods" }));
}

test("lists connected Google and masked verified phone with signed-in account maintenance", async () => {
  const methods = await showSettings({
    app_metadata: { providers: ["google", "phone"] },
    phone: "254712345678",
    phone_confirmed_at: "2026-12-01T00:00:00Z",
  });
  expect(methods.getByText("Google")).toBeInTheDocument();
  expect(methods.getByText("Number ending in 5678")).toBeInTheDocument();
  expect(
    methods.queryByText(/712345678|712000888|Change password/),
  ).not.toBeInTheDocument();
  expect(
    methods.getByRole("link", { name: "Get help updating a sign-in method" }),
  ).toHaveAttribute("href", "/contact?topic=support&issue=sign-in-methods");
});

test("a profile phone and an unverified auth phone are never listed as sign-in methods", async () => {
  const methods = await showSettings({
    phone: "+254712345678",
    user_metadata: { provider: "google" },
  });
  expect(
    methods.getByText("No Google account or verified mobile number is linked."),
  ).toBeInTheDocument();
  expect(methods.queryByText(/5678|0888/)).not.toBeInTheDocument();
  expect(
    methods.queryByRole("link", { name: /signing in/i }),
  ).not.toBeInTheDocument();
});
