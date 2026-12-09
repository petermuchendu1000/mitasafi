/**
 * @jest-environment jsdom
 */

/**
 * The store behind the navbar's "are you signed in" question.
 *
 * The navbar's own behaviour is asserted in
 * src/components/landing/__tests__/HomeNavbar.auth.test.tsx. What is here is
 * the part that cannot be reached through a component: the three states, and
 * what happens when reading the session fails rather than returning null.
 *
 * WHY THE FAILURE CASES LIVE HERE AND NOT IN THE NAVBAR TEST
 *   The navbar also renders NotificationCenter, and useNotifications.ts:134
 *   builds its own browser client in a useMemo with no try/catch. A createClient
 *   that throws therefore takes the whole render down before the auth slot is
 *   reached, so the navbar cannot show what this hook does in that case.
 *
 * WHY THE MOCK IS MUTABLE RATHER THAN RE-REQUIRED
 *   jest.resetModules() would hand the component under test a second copy of
 *   React while this file's render() keeps the first, and its hooks would have
 *   no dispatcher. So the mock is installed once and swapped per test, and the
 *   module store is cleared by its own exported reset.
 */

import { act, render, screen, waitFor } from "@testing-library/react";
import { resetSignedInStore, useSignedIn } from "../useSignedIn";

const SESSION = { user: { id: "u1" } };

// The `mock` prefix is what lets the hoisted jest.mock factory reference these.
let mockGetSession: () => Promise<unknown>;
let mockEmitAuthChange: (session: unknown) => void;
let mockClientThrows = false;
let mockClientBuilds = 0;

jest.mock("@/lib/supabase/client", () => ({
  createClient: () => {
    mockClientBuilds += 1;
    if (mockClientThrows) throw new Error("no env");
    return {
      auth: {
        getSession: () => mockGetSession(),
        onAuthStateChange: (cb: (event: string, s: unknown) => void) => {
          mockEmitAuthChange = (next) => cb("SIGNED_OUT", next);
          return { data: { subscription: { unsubscribe: jest.fn() } } };
        },
      },
    };
  },
}));

/** A session read that never settles: the first frame of every page load. */
const PENDING = () => new Promise<unknown>(() => {});

function settled(session: unknown) {
  return () => Promise.resolve({ data: { session } });
}

/**
 * Prints the value rather than returning it, so the assertions read the same
 * thing a navbar would branch on. "pending" stands for null because an empty
 * string is indistinguishable from a component that failed to render.
 */
function Probe({ assume }: { assume?: boolean }) {
  const signedIn = useSignedIn(assume);
  return (
    <span data-testid="v">
      {signedIn === null ? "pending" : String(signedIn)}
    </span>
  );
}

function value() {
  return screen.getByTestId("v").textContent;
}

beforeEach(() => {
  resetSignedInStore();
  mockClientThrows = false;
  mockClientBuilds = 0;
  mockEmitAuthChange = () => {};
  mockGetSession = settled(null);
});

describe("reading the session", () => {
  it("is not known on the first render", () => {
    mockGetSession = PENDING;
    render(<Probe />);

    expect(value()).toBe("pending");
  });

  it("is true once a session comes back", async () => {
    mockGetSession = settled(SESSION);
    render(<Probe />);

    await waitFor(() => expect(value()).toBe("true"));
  });

  it("is false once no session comes back", async () => {
    mockGetSession = settled(null);
    render(<Probe />);

    await waitFor(() => expect(value()).toBe("false"));
  });

  it("is false when the read rejects", async () => {
    mockGetSession = () => Promise.reject(new Error("offline"));
    render(<Probe />);

    await waitFor(() => expect(value()).toBe("false"));
  });

  it("is false when the browser client cannot be built", async () => {
    // "Log in" is the safer of the two to show someone whose session cannot be
    // read: it leads somewhere useful either way, where a dashboard link shown
    // to an anonymous visitor does not.
    mockClientThrows = true;
    render(<Probe />);

    await waitFor(() => expect(value()).toBe("false"));
  });
});

describe("assume", () => {
  it("stands in while the session is unknown", () => {
    mockGetSession = PENDING;
    render(<Probe assume />);

    expect(value()).toBe("true");
  });

  it("is only a starting value, not an answer", async () => {
    mockGetSession = settled(null);
    render(<Probe assume />);

    await waitFor(() => expect(value()).toBe("false"));
  });

  it("is ignored once the session is known", async () => {
    mockGetSession = settled(SESSION);
    render(<Probe assume={false} />);

    await waitFor(() => expect(value()).toBe("true"));
  });
});

describe("a change made elsewhere", () => {
  it("corrects a value that is already on screen", async () => {
    mockGetSession = settled(SESSION);
    render(<Probe />);
    await waitFor(() => expect(value()).toBe("true"));

    // onAuthStateChange fires for a sign-out in another tab too.
    act(() => mockEmitAuthChange(null));

    expect(value()).toBe("false");
  });

  it("corrects a value that assume had guessed", async () => {
    mockGetSession = PENDING;
    render(<Probe assume />);
    expect(value()).toBe("true");

    act(() => mockEmitAuthChange(null));

    expect(value()).toBe("false");
  });
});

describe("the store is shared", () => {
  it("builds one client however many callers there are", async () => {
    mockGetSession = settled(SESSION);
    render(
      <>
        <Probe />
        <Probe />
        <Probe />
      </>,
    );

    await waitFor(() =>
      expect(screen.getAllByTestId("v").map((n) => n.textContent)).toEqual([
        "true",
        "true",
        "true",
      ]),
    );
    expect(mockClientBuilds).toBe(1);
  });
});
