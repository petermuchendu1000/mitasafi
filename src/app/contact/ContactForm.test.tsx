import { act, fireEvent, render, screen } from "@testing-library/react";
import { CONTACT_EMAIL, SUPPORT_EMAIL } from "@/lib/site/urls";
import { ContactForm } from "./ContactForm";
import ContactPage from "./page";
import { parseContactContext, parseContactTopic } from "./topics";

jest.mock("@/components/landing", () => ({
  Navbar: () => null,
  Footer: () => null,
}));

const firstId = "148964ea-5905-4a3c-9d9b-e50578d5294d";
const nextId = "e0eafefd-3dc0-4ff9-9e29-78a91276d35c";
const message = "Please help me list a new set of apartments.";
const fetchContact = jest.fn();
const randomUUID = jest.fn();
const originalFetch = globalThis.fetch;
const initialUUID = Object.getOwnPropertyDescriptor(
  globalThis.crypto,
  "randomUUID",
);

beforeEach(() => {
  fetchContact.mockReset();
  randomUUID.mockReset().mockReturnValueOnce(firstId).mockReturnValue(nextId);
  globalThis.fetch = fetchContact;
  Object.defineProperty(globalThis.crypto, "randomUUID", {
    configurable: true,
    value: randomUUID,
  });
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  if (initialUUID) {
    Object.defineProperty(globalThis.crypto, "randomUUID", initialUUID);
  } else {
    Reflect.deleteProperty(globalThis.crypto, "randomUUID");
  }
});

function response(status: number, body?: unknown) {
  return { status, json: async () => body };
}

function fillForm() {
  render(<ContactForm initialTopic="enterprise" />);
  fireEvent.change(screen.getByLabelText("Full name"), {
    target: { value: "  Amani Demo  " },
  });
  fireEvent.change(screen.getByLabelText("Email address"), {
    target: { value: "Hello@Example.invalid" },
  });
  fireEvent.change(screen.getByLabelText("Message"), {
    target: { value: message },
  });
}

function submit() {
  fireEvent.submit(screen.getByRole("form", { name: "Send us a message" }));
}

function posted(index: number) {
  const [url, request] = fetchContact.mock.calls[index];
  expect(url).toBe("/api/contact");
  expect(request.method).toBe("POST");
  return JSON.parse(request.body);
}

it("preserves known campaign topics and rejects unknown or ambiguous query values", () => {
  expect(parseContactTopic("enterprise")).toBe("enterprise");
  expect(parseContactTopic("partnership")).toBe("partnership");
  expect(parseContactTopic(["enterprise", "support"])).toBe("general");
  expect(parseContactTopic("__proto__")).toBe("general");
});

it("submits the real request and focuses its confirmed receipt", async () => {
  fetchContact.mockResolvedValueOnce(response(202, { reference: firstId }));
  fillForm();
  expect(screen.getByLabelText("Topic")).toHaveValue("enterprise");
  submit();
  expect(posted(0)).toEqual({
    requestId: firstId,
    name: "Amani Demo",
    email: "hello@example.invalid",
    topic: "enterprise",
    message,
  });
  const receipt = await screen.findByRole("heading", {
    name: "Message received",
  });
  expect(receipt).toHaveFocus();
  expect(screen.getByText(firstId)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Send another message" }));
  expect(screen.getByLabelText("Full name")).toHaveFocus();
  expect(screen.getByLabelText("Message")).toHaveValue("");
});

it("retains a draft and reuses its UUID if the first response is lost", async () => {
  fetchContact.mockRejectedValueOnce(new Error("Connection interrupted"));
  fetchContact.mockResolvedValueOnce(response(202, { reference: firstId }));
  fillForm();
  submit();
  expect(await screen.findByRole("alert")).toHaveFocus();
  expect(screen.getByLabelText("Email address")).toHaveValue(
    "Hello@Example.invalid",
  );
  expect(screen.getByLabelText("Message")).toHaveValue(message);
  expect(
    screen.queryByRole("heading", { name: "Message received" }),
  ).not.toBeInTheDocument();
  submit();
  expect(
    await screen.findByRole("heading", { name: "Message received" }),
  ).toBeInTheDocument();
  expect(posted(1)).toEqual(posted(0));
});

it("uses a new request ID for an edited message after an unsuccessful send", async () => {
  fetchContact.mockResolvedValueOnce(response(503));
  fetchContact.mockResolvedValueOnce(response(202, { reference: nextId }));
  fillForm();
  submit();
  await screen.findByRole("alert");
  fireEvent.change(screen.getByLabelText("Message"), {
    target: { value: `${message} I have three units.` },
  });
  submit();
  await screen.findByRole("heading", { name: "Message received" });
  expect(posted(1).requestId).toBe(nextId);
  expect(posted(1).message).toContain("three units");
});

it("replaces a conflicting ID on the next retry while retaining the draft", async () => {
  fetchContact.mockResolvedValueOnce(response(409));
  fetchContact.mockResolvedValueOnce(response(202, { reference: nextId }));
  fillForm();
  submit();
  await screen.findByRole("alert");
  submit();
  await screen.findByRole("heading", { name: "Message received" });
  expect(posted(1)).toEqual({ ...posted(0), requestId: nextId });
});

it.each([
  [200, { reference: firstId }],
  [202, { reference: "bad-reference" }],
  [202, { reference: nextId }],
])(
  "does not claim receipt for a mismatched %s response",
  async (status, body) => {
    fetchContact.mockResolvedValueOnce(response(status, body));
    fillForm();
    submit();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /couldn’t confirm/,
    );
    expect(screen.getByLabelText("Message")).toHaveValue(message);
    expect(
      screen.queryByRole("heading", { name: "Message received" }),
    ).not.toBeInTheDocument();
  },
);

it("opens small refunds as support and waits for the customer to submit", async () => {
  jest.mocked(fetch).mockResolvedValueOnce({
    status: 202,
    json: async () => ({ reference: firstId }),
  } as Response);
  render(
    await ContactPage({
      searchParams: Promise.resolve({
        topic: "support",
        issue: "small-deposit-refund",
      }),
    }),
  );

  expect(
    screen.getByRole("heading", { name: "Help with a small deposit refund" }),
  ).toBeVisible();
  expect(screen.queryByLabelText("Topic")).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
  expect(screen.getByLabelText("How can we help?")).toHaveAccessibleDescription(
    "Include the reference from your move-out statement and the agreed refund amount.",
  );
  fireEvent.change(screen.getByLabelText("Full name"), {
    target: { value: "Sample Contact" },
  });
  fireEvent.change(screen.getByLabelText("Email address"), {
    target: { value: "person@example.invalid" },
  });
  fireEvent.change(screen.getByLabelText("How can we help?"), {
    target: { value: "Please check the agreed KES 9.99 refund in my statement." },
  });
  fireEvent.submit(screen.getByRole("form", { name: "Send a support request" }));
  await screen.findByRole("heading", { name: "Message received" });
  expect(posted(0)).toMatchObject({
    topic: "support",
    issue: "small-deposit-refund",
  });
});

it("guards against duplicate submission while a request is pending", async () => {
  fetchContact.mockImplementationOnce(() => Promise.resolve(response(429)));
  fillForm();
  submit();
  expect(screen.getByRole("button", { name: "Sending…" })).toBeDisabled();
  submit();
  expect(await screen.findByRole("alert")).toHaveTextContent(/try again later/);
  expect(fetchContact).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("button", { name: "Send message" })).toBeEnabled();
});

it("validates the trimmed message before making a network request", async () => {
  fillForm();
  fireEvent.change(screen.getByLabelText("Message"), {
    target: { value: "                     Short question.     " },
  });
  submit();
  expect(await screen.findByRole("alert")).toHaveTextContent(/at least 20/);
  expect(fetchContact).not.toHaveBeenCalled();
});

it("releases a stalled submission and retains its draft after the timeout", async () => {
  jest.useFakeTimers();
  try {
    fetchContact.mockImplementationOnce(
      (_url, { signal }: RequestInit) =>
        new Promise((_resolve, reject) => {
          signal?.addEventListener(
            "abort",
            () => reject(new Error("Timed out")),
            { once: true },
          );
        }),
    );
    fillForm();
    submit();
    await act(async () => jest.advanceTimersByTime(15_000));
    expect(screen.getByRole("alert")).toHaveTextContent(/couldn’t confirm/);
    expect(screen.getByLabelText("Message")).toHaveValue(message);
    expect(screen.getByRole("button", { name: "Send message" })).toBeEnabled();
  } finally {
    jest.useRealTimers();
  }
});

it("keeps old topic links and recognizes explicit issues only for support", () => {
  expect(parseContactContext({ type: "enterprise" })).toEqual({
    topic: "enterprise",
    supportIssue: undefined,
  });
  expect(parseContactContext({ topic: "support", issue: "sign-in" })).toEqual({
    topic: "support",
    supportIssue: "sign-in",
  });
  expect(
    parseContactContext({ topic: "support", issue: "sign-in-methods" })
      .supportIssue,
  ).toBe("sign-in-methods");
  expect(
    parseContactContext({ topic: "enterprise", issue: "sign-in" }).supportIssue,
  ).toBeUndefined();
  expect(
    parseContactContext({ topic: ["support", "press"], issue: "sign-in" })
      .supportIssue,
  ).toBeUndefined();
});

it("sends an access case through support and waits for its durable reference", async () => {
  jest.mocked(fetch).mockResolvedValueOnce({
    status: 202,
    json: async () => ({ reference: firstId }),
  } as Response);

  render(<ContactForm initialTopic="support" supportIssue="sign-in" />);
  expect(screen.queryByLabelText("Topic")).toBeNull();
  expect(screen.getByLabelText("How can we help?")).toHaveAccessibleDescription(
    "Leave out passwords and verification codes.",
  );
  fireEvent.change(screen.getByLabelText("Full name"), {
    target: { value: "Sample Contact" },
  });
  fireEvent.change(screen.getByLabelText("Email address"), {
    target: { value: "person@example.invalid" },
  });
  fireEvent.change(screen.getByLabelText("How can we help?"), {
    target: { value: "I can no longer receive texts at the old number." },
  });
  fireEvent.submit(
    screen.getByRole("form", { name: "Send a support request" }),
  );
  expect(
    await screen.findByRole("heading", { name: "Message received" }),
  ).toHaveFocus();
  expect(posted(0)).toMatchObject({
    topic: "support",
    issue: "sign-in",
    message: "I can no longer receive texts at the old number.",
  });
});

it.each([
  [{}, CONTACT_EMAIL],
  [{ topic: "support", issue: "sign-in" }, SUPPORT_EMAIL],
])(
  "offers a direct email fallback in each contact context",
  async (query, address) => {
    render(await ContactPage({ searchParams: Promise.resolve(query) }));
    expect(screen.getByRole("link", { name: address })).toHaveAttribute(
      "href",
      "mailto:" + address,
    );
  },
);
