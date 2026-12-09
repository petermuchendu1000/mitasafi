/**
 * @jest-environment jsdom
 */

/**
 * The wrapper that keeps a sign-in prompt away from someone already signed in.
 *
 * Three states, and only one of them draws anything. The unknown state draws
 * nothing on purpose: this exists to stop "Already have an account?" reaching
 * a person who does, and a frame of it is the same defect, briefly.
 */

import { render, screen, waitFor } from "@testing-library/react";
import { SignedOutOnly } from "../SignedOutOnly";
import { resetSignedInStore } from "@/hooks/useSignedIn";

// The `mock` prefix is what lets the hoisted factory reference this.
let mockGetSession: () => Promise<unknown>;

jest.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    auth: {
      getSession: () => mockGetSession(),
      onAuthStateChange: () => ({
        data: { subscription: { unsubscribe: jest.fn() } },
      }),
    },
  }),
}));

const PENDING = () => new Promise<unknown>(() => {});

function settled(session: unknown) {
  return () => Promise.resolve({ data: { session } });
}

beforeEach(() => {
  resetSignedInStore();
  mockGetSession = settled(null);
});

it("shows the prompt to someone who is not signed in", async () => {
  render(
    <SignedOutOnly>
      <p>Already have an account?</p>
    </SignedOutOnly>,
  );

  await waitFor(() =>
    expect(screen.getByText("Already have an account?")).toBeInTheDocument(),
  );
});

it("keeps it away from someone who is", async () => {
  mockGetSession = settled({ user: { id: "u1" } });
  render(
    <SignedOutOnly>
      <p>Already have an account?</p>
    </SignedOutOnly>,
  );

  // Give the resolution a tick to land, so this cannot pass on timing alone.
  await Promise.resolve();
  expect(screen.queryByText("Already have an account?")).toBeNull();
});

it("draws nothing while the session is unknown", () => {
  mockGetSession = PENDING;
  render(
    <SignedOutOnly>
      <p>Already have an account?</p>
    </SignedOutOnly>,
  );

  expect(screen.queryByText("Already have an account?")).toBeNull();
});
