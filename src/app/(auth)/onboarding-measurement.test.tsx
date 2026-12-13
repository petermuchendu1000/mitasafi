import { StrictMode } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { trackGrowth } from "@/lib/analytics/use-growth";
import { readActiveRoles } from "@/lib/identity/roles";
import { propertyTeamClaimPath } from "@/lib/security/route-access";
import { customerServicesOverviewPath } from "@/lib/tenant/account-link";
import LoginPage from "./login/page";
import SignupPage from "./signup/page";
import { ProviderTypeForm } from "./onboarding/provider-type/ProviderTypeForm";
import { setProviderType } from "./onboarding/provider-type/actions";

jest.mock("@/lib/analytics/use-growth", () => ({ trackGrowth: jest.fn() }));
jest.mock("@/lib/performance", () => ({
  usePageLoadPerformance: jest.fn(),
  useComponentPerformance: jest.fn(),
  useMeasureAsync: () => (_name: string, action: () => Promise<unknown>) =>
    action(),
}));
jest.mock("@/lib/identity/roles", () => ({
  ...jest.requireActual("@/lib/identity/roles"),
  readActiveRoles: jest.fn(),
}));
jest.mock("next/navigation", () => ({
  useRouter: () => router,
  useSearchParams: () => params,
}));
jest.mock("@/lib/supabase/client", () => ({ createClient: () => supabase }));
jest.mock("./AuthPanel", () => ({
  AuthPanel: ({ children }: { children: React.ReactNode }) => (
    <main>{children}</main>
  ),
  AuthHeading: ({
    title,
    children,
  }: {
    title: string;
    children: React.ReactNode;
  }) => (
    <>
      <h1>{title}</h1>
      {children}
    </>
  ),
  AuthLoading: () => null,
}));
jest.mock("./onboarding/provider-type/actions", () => ({
  setProviderType: jest.fn(),
}));

const router = { push: jest.fn(), replace: jest.fn() };
const params = new URLSearchParams();
const auth = {
  signInWithOtp: jest.fn(),
  verifyOtp: jest.fn(),
  signInWithOAuth: jest.fn(),
  getUser: jest.fn(),
  signOut: jest.fn(),
};
const single = jest.fn();
const upsert = jest.fn();
const rpc = jest.fn();
const supabase = {
  auth,
  rpc,
  from: () => ({ select: () => ({ eq: () => ({ single }) }), upsert }),
};

function events() {
  return jest.mocked(trackGrowth).mock.calls.map((call) => {
    expect(call[0]).toBe("onboarding");
    expect(call).toHaveLength(2);
    return call[1];
  });
}

function fillPhone() {
  fireEvent.change(screen.getByRole("textbox", { name: "Mobile number" }), {
    target: { value: "0712345678" },
  });
}

async function requestCode() {
  fillPhone();
  fireEvent.click(screen.getByRole("button", { name: "Text me a code" }));
  await screen.findByRole("heading", { name: "Check your phone" });
}

function verifyCode(name: string) {
  fireEvent.change(screen.getByRole("textbox", { name: "Verification code" }), {
    target: { value: "123456" },
  });
  fireEvent.click(screen.getByRole("button", { name }));
}

beforeEach(() => {
  jest.clearAllMocks();
  for (const key of [...params.keys()]) params.delete(key);
  auth.signInWithOtp.mockReset().mockResolvedValue({ error: null });
  auth.verifyOtp.mockReset().mockResolvedValue({
    data: { user: { id: "private-user-id", email: "private@example.test" } },
    error: null,
  });
  auth.signInWithOAuth.mockReset().mockResolvedValue({
    data: { url: "https://example.test/private-redirect" },
    error: null,
  });
  single
    .mockReset()
    .mockResolvedValue({ data: { id: "private-user-id" }, error: null });
  upsert.mockReset().mockResolvedValue({ error: null });
  rpc.mockReset().mockResolvedValue({ error: null });
  jest.mocked(readActiveRoles).mockResolvedValue({ roles: [], error: null });
  jest.mocked(setProviderType).mockReset().mockResolvedValue({ success: true });
});

test("login records view once, missing number, SMS send and resend, and final success", async () => {
  render(
    <StrictMode>
      <LoginPage />
    </StrictMode>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Text me a code" }));
  expect(auth.signInWithOtp).not.toHaveBeenCalled();
  expect(events()).toEqual([
    "signin_view",
    "signin_submit",
    "signin_validation_failed",
  ]);

  await requestCode();
  expect(auth.signInWithOtp).toHaveBeenLastCalledWith({
    phone: "+254712345678",
    options: { shouldCreateUser: false },
  });
  fireEvent.click(screen.getByRole("button", { name: "Resend code" }));
  await screen.findByText("We sent a new code.");
  expect(auth.signInWithOtp).toHaveBeenLastCalledWith({
    phone: "+254712345678",
    options: { shouldCreateUser: false },
  });
  verifyCode("Verify and log in");
  await waitFor(() => expect(router.push).toHaveBeenCalledWith("/signup"));

  expect(events()).toEqual([
    "signin_view",
    "signin_submit",
    "signin_validation_failed",
    "signin_submit",
    "signin_code_sent",
    "signin_submit",
    "signin_code_sent",
    "signin_submit",
    "signin_success",
  ]);
});

test("login rejected code and unavailable service stay separate", async () => {
  auth.verifyOtp.mockResolvedValueOnce({
    data: { user: null },
    error: { status: 403, message: "Invalid code" },
  });
  auth.verifyOtp.mockRejectedValueOnce(new Error("Private outage"));
  render(<LoginPage />);
  await requestCode();
  verifyCode("Verify and log in");
  await screen.findByText(
    "That code didn’t work. Check the latest text or request a new code.",
  );
  expect(
    screen.getByRole("link", { name: "Get help signing in" }),
  ).toHaveAttribute("href", "/help/sign-in?issue=code");
  verifyCode("Verify and log in");
  await screen.findByText("Verification failed. Please try again.");
  expect(events()).toEqual([
    "signin_view",
    "signin_submit",
    "signin_code_sent",
    "signin_submit",
    "signin_validation_failed",
    "signin_submit",
    "signin_unavailable",
  ]);
  expect(router.push).not.toHaveBeenCalled();
});

test("login links to routine and contextual help with a validated return path", async () => {
  params.set("redirectTo", "/properties?location=juja");
  render(<LoginPage />);
  const help = () => screen.getByRole("link", { name: "Get help signing in" });
  expect(help()).toHaveAttribute(
    "href",
    "/help/sign-in?redirectTo=%2Fproperties%3Flocation%3Djuja",
  );

  await requestCode();
  expect(help()).toHaveAttribute(
    "href",
    "/help/sign-in?issue=phone&redirectTo=%2Fproperties%3Flocation%3Djuja",
  );
});

test.each([
  "/properties?location=juja",
  "/saved",
  "/dashboard/searches",
  "/dashboard/notifications",
  "/dashboard/bookings/laundry",
  "/dashboard/bookings/messages",
  "/dashboard/bookings/b7246fcd-2c9d-446e-a92d-0f25e63f1953/quote",
  "/dashboard/rent/utilities",
  "/dashboard/rent/building-notices/c721addf-2fe9-4ded-98a0-1a4c8407d991",
  "/dashboard/rent/messages/c721addf-2fe9-4ded-98a0-1a4c8407d991?before=571abb83-4143-433c-8551-ad08035fe2d3",
  "/dashboard/rent?lease=c721addf-2fe9-4ded-98a0-1a4c8407d991",
  customerServicesOverviewPath,
  "/dashboard/team?assignment=cb55d208-9e6d-42f9-a380-f8508496fc9c&repairs=2",
])(
  "an existing roleless phone account can continue to %s",
  async (destination) => {
    params.set("redirectTo", destination);
    render(<LoginPage />);
    await requestCode();
    verifyCode("Verify and log in");
    await waitFor(() => expect(router.push).toHaveBeenCalledWith(destination));
  },
);

test.each([
  "/dashboard/provider/settings",
  "/dashboard/searches-internal",
  "/dashboard/rentals",
  "/dashboard/team-admin",
  `${propertyTeamClaimPath}-tools`,
  `${propertyTeamClaimPath}/history`,
])(
  "a roleless phone account still goes through role setup before %s",
  async (destination) => {
    params.set("redirectTo", destination);
    render(<LoginPage />);
    await requestCode();
    verifyCode("Verify and log in");
    await waitFor(() =>
      expect(router.push).toHaveBeenCalledWith(
        "/signup?redirectTo=" + encodeURIComponent(destination),
      ),
    );
  },
);

test("team invite signup verifies a phone-only session before continuing without a marketplace role", async () => {
  params.set(
    "redirectTo",
    `${propertyTeamClaimPath}?code=private-code#private-fragment`,
  );
  params.set("role", "landlord");
  params.set("intent", "manage");
  params.set("showWarning", "true");
  auth.verifyOtp.mockResolvedValueOnce({
    data: {
      user: { id: "staff-account" },
      session: { access_token: "session" },
    },
    error: null,
  });

  render(<SignupPage />);
  expect(
    screen.getByRole("heading", {
      name: "Create an account to join your property team",
    }),
  ).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "Continue with Google" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Landlord" }),
  ).not.toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Log in" })).toHaveAttribute(
    "href",
    `/login?redirectTo=${encodeURIComponent(propertyTeamClaimPath)}`,
  );
  expect(
    screen.getByRole("link", { name: "Terms of Service" }),
  ).toHaveAttribute("href", "/terms");
  expect(screen.getByRole("link", { name: "Privacy Policy" })).toHaveAttribute(
    "href",
    "/privacy",
  );

  await requestCode();
  expect(auth.signInWithOtp).toHaveBeenCalledWith({ phone: "+254712345678" });
  expect(screen.getByRole("link", { name: "Terms of Service" })).toBeVisible();
  verifyCode("Verify and continue");
  await waitFor(() =>
    expect(router.push).toHaveBeenCalledWith(propertyTeamClaimPath),
  );
  expect(auth.getUser).not.toHaveBeenCalled();
  expect(readActiveRoles).not.toHaveBeenCalled();
  expect(single).not.toHaveBeenCalled();
  expect(rpc).not.toHaveBeenCalled();
  expect(upsert).not.toHaveBeenCalled();
  expect(events()).not.toContain("signup_account_ready");
});

test.each([true, false])(
  "team invite login preserves a verified session with profile present: %s",
  async (hasProfile) => {
    params.set("redirectTo", propertyTeamClaimPath);
    single.mockResolvedValueOnce({
      data: hasProfile ? { id: "staff-account" } : null,
      error: null,
    });
    auth.verifyOtp.mockResolvedValueOnce({
      data: {
        user: { id: "staff-account" },
        session: { access_token: "session" },
      },
      error: null,
    });

    render(<LoginPage />);
    expect(
      screen.getByRole("heading", {
        name: "Log in to join your property team",
      }),
    ).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Create an account" }),
    ).toHaveAttribute(
      "href",
      `/signup?redirectTo=${encodeURIComponent(propertyTeamClaimPath)}`,
    );
    expect(
      screen.queryByRole("button", { name: "Continue with Google" }),
    ).not.toBeInTheDocument();
    await requestCode();
    expect(auth.signInWithOtp).toHaveBeenCalledWith({
      phone: "+254712345678",
      options: { shouldCreateUser: false },
    });
    verifyCode("Verify and log in");
    await waitFor(() =>
      expect(router.push).toHaveBeenCalledWith(propertyTeamClaimPath),
    );
    expect(auth.signOut).not.toHaveBeenCalled();
    expect(readActiveRoles).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  },
);

test.each([
  [LoginPage, "Verify and log in"],
  [SignupPage, "Verify and continue"],
] as const)(
  "a team invite OTP result without a session cannot continue in %p",
  async (Page, button) => {
    params.set("redirectTo", propertyTeamClaimPath);
    auth.verifyOtp.mockResolvedValueOnce({
      data: { user: { id: "staff-account" }, session: null },
      error: null,
    });

    render(<Page />);
    await requestCode();
    verifyCode(button);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Verification failed. Please try again.",
    );
    expect(router.push).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  },
);

test("login surfaces a callback failure and never carries an outside redirect into support", () => {
  const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
  try {
    params.set("error", "auth_failed");
    params.set("redirectTo", "//example.invalid/path");
    render(<LoginPage />);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "We couldn’t finish signing you in.",
    );
    expect(
      screen.getByRole("link", { name: "Get help signing in" }),
    ).toHaveAttribute("href", "/help/sign-in?issue=callback");
  } finally {
    warn.mockRestore();
  }
});

test("phone rate limits use friendly recovery without repeating server diagnostics", async () => {
  auth.signInWithOtp.mockResolvedValueOnce({
    error: { status: 429, message: "Provider diagnostic" },
  });
  render(<LoginPage />);
  fillPhone();
  fireEvent.click(screen.getByRole("button", { name: "Text me a code" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Wait a few minutes",
  );
  expect(screen.queryByText("Provider diagnostic")).not.toBeInTheDocument();
  expect(
    screen.getByRole("link", { name: "Get help signing in" }),
  ).toHaveAttribute("href", "/help/sign-in?issue=phone");
});

test("Google failure keeps the person on login and offers Google recovery", async () => {
  params.set("redirectTo", "/dashboard/settings");
  auth.signInWithOAuth.mockResolvedValueOnce({
    data: { url: null },
    error: { message: "Internal detail" },
  });
  const locationBefore = window.location.href;
  render(<LoginPage />);
  fireEvent.click(screen.getByRole("button", { name: "Continue with Google" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "We couldn’t connect to Google.",
  );
  expect(screen.queryByText("Internal detail")).not.toBeInTheDocument();
  expect(window.location.href).toBe(locationBefore);
  expect(
    screen.getByRole("link", { name: "Get help signing in" }),
  ).toHaveAttribute(
    "href",
    "/help/sign-in?issue=google&redirectTo=%2Fdashboard%2Fsettings",
  );
});

test.each([
  [LoginPage, "signin"],
  [SignupPage, "signup"],
] as const)(
  "counts a Google handoff without marking success for %p",
  async (Page, stage) => {
    render(<Page />);
    fireEvent.click(
      screen.getByRole("button", { name: "Continue with Google" }),
    );
    await waitFor(() =>
      expect(events()).toEqual([
        `${stage}_view`,
        `${stage}_submit`,
        `${stage}_google_handoff`,
      ]),
    );
    expect(router.push).not.toHaveBeenCalled();
  },
);

test("signup waits for successful identity provisioning before marking account ready", async () => {
  single.mockResolvedValueOnce({ data: null, error: null });
  render(<SignupPage />);
  await requestCode();
  verifyCode("Verify and continue");
  await waitFor(() => expect(router.push).toHaveBeenCalledWith("/properties"));
  expect(rpc).toHaveBeenCalledWith("provision_identity", expect.anything());
  expect(events()).toEqual([
    "signup_view",
    "signup_submit",
    "signup_code_sent",
    "signup_submit",
    "signup_account_ready",
  ]);
});

test("signup provisioning failure produces unavailable without an account ready milestone", async () => {
  const errorLog = jest.spyOn(console, "error").mockImplementation(() => {});
  try {
    single.mockResolvedValueOnce({ data: null, error: null });
    rpc.mockResolvedValueOnce({
      error: { message: "Private structured error" },
    });
    render(<SignupPage />);
    await requestCode();
    verifyCode("Verify and continue");
    await screen.findByText(
      "We could not finish creating your account. Please try again.",
    );
    expect(events()).toEqual([
      "signup_view",
      "signup_submit",
      "signup_code_sent",
      "signup_submit",
      "signup_unavailable",
    ]);
    expect(router.push).not.toHaveBeenCalled();
  } finally {
    errorLog.mockRestore();
  }
});

test("provider setup counts native invalid submit once, save failure and success without choice values", async () => {
  jest.mocked(setProviderType).mockResolvedValueOnce({
    success: false,
    error: "Private action diagnostic",
  });
  render(
    <StrictMode>
      <ProviderTypeForm redirectTo="/dashboard/provider/private-destination" />
    </StrictMode>,
  );
  const submit = screen.getByRole("button", {
    name: "Create provider account",
  });
  fireEvent.click(submit);
  expect(events()).toEqual([
    "provider_type_view",
    "provider_type_submit",
    "provider_type_validation_failed",
  ]);
  expect(setProviderType).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("radio", { name: "Registered business" }));
  fireEvent.click(submit);
  await screen.findByText("Private action diagnostic");
  fireEvent.click(submit);
  await waitFor(() =>
    expect(router.replace).toHaveBeenCalledWith(
      "/dashboard/provider/private-destination",
    ),
  );
  expect(events()).toEqual([
    "provider_type_view",
    "provider_type_submit",
    "provider_type_validation_failed",
    "provider_type_submit",
    "provider_type_unavailable",
    "provider_type_submit",
    "provider_type_saved",
  ]);
});
