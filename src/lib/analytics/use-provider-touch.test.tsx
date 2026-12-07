import { StrictMode } from "react";
import { fireEvent, render } from "@testing-library/react";
import { providerTouchEndpoint } from "./provider-touch";
import { ProviderContactLink, ProviderTouchView } from "./use-provider-touch";

const send = jest.fn();
const originalFetch = globalThis.fetch;
const providerId = "6c076378-d49d-42d5-abf4-3d6028f90bf0";
const anotherProviderId = "d138eb2f-c242-4f95-abcf-ea8512607722";

function calls() {
  return send.mock.calls.map(([url, options]) => {
    expect(url).toBe(providerTouchEndpoint);
    expect(options).toMatchObject({
      credentials: "omit",
      referrerPolicy: "no-referrer",
      keepalive: true,
    });
    return JSON.parse(options.body);
  });
}

beforeEach(() => {
  send.mockClear().mockResolvedValue({ ok: true });
  globalThis.fetch = send;
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  document.cookie = "mitasafi_analytics=; Max-Age=0; Path=/";
});

test("mounted views discard duplicates and report only public provider and fixed metric", () => {
  const { rerender } = render(
    <StrictMode>
      <ProviderTouchView providerId={providerId} metric="profile_view" />
    </StrictMode>,
  );
  rerender(
    <StrictMode>
      <ProviderTouchView providerId={providerId} metric="profile_view" />
    </StrictMode>,
  );
  rerender(
    <StrictMode>
      <ProviderTouchView providerId={providerId} metric="service_view" />
    </StrictMode>,
  );
  rerender(
    <StrictMode>
      <ProviderTouchView
        providerId={anotherProviderId}
        metric="request_form_open"
      />
    </StrictMode>,
  );
  expect(calls()).toEqual([
    { providerId, metric: "profile_view" },
    { providerId, metric: "service_view" },
    { providerId: anotherProviderId, metric: "request_form_open" },
  ]);
});

test("call and WhatsApp activations preserve navigation and keep the destination out of the payload", () => {
  const { getByRole } = render(
    <>
      <ProviderContactLink
        providerId={providerId}
        metric="call_intent"
        href="tel:+254700000000"
      >
        <span>Call</span>
      </ProviderContactLink>
      <ProviderContactLink
        providerId={providerId}
        metric="whatsapp_intent"
        href="https://wa.me/254700000000?text=private"
        target="_blank"
        rel="noopener noreferrer"
      >
        WhatsApp
      </ProviderContactLink>
      <ProviderContactLink
        providerId={providerId}
        metric="call_intent"
        href="tel:+254700000000"
        onClick={(event) => event.preventDefault()}
      >
        Blocked
      </ProviderContactLink>
      <ProviderContactLink
        providerId={null}
        metric="call_intent"
        href="tel:+254700000000"
      >
        Own profile
      </ProviderContactLink>
    </>,
  );
  const call = getByRole("link", { name: "Call" });
  const whatsapp = getByRole("link", { name: "WhatsApp" });
  expect(whatsapp).toHaveAttribute(
    "href",
    "https://wa.me/254700000000?text=private",
  );
  expect(whatsapp).toHaveAttribute("target", "_blank");
  expect(fireEvent.click(call.querySelector("span")!)).toBe(true);
  expect(
    fireEvent(
      whatsapp,
      new MouseEvent("auxclick", {
        bubbles: true,
        cancelable: true,
        button: 1,
      }),
    ),
  ).toBe(true);
  fireEvent(whatsapp, new MouseEvent("auxclick", { bubbles: true, button: 2 }));
  fireEvent.click(getByRole("link", { name: "Blocked" }));
  fireEvent.click(getByRole("link", { name: "Own profile" }));
  expect(calls()).toEqual([
    { providerId, metric: "call_intent" },
    { providerId, metric: "whatsapp_intent" },
  ]);
});

test.each(["off", "globalPrivacyControl", "doNotTrack"] as const)(
  "honors the %s privacy preference for views and links",
  (pref) => {
    const previous = Object.getOwnPropertyDescriptor(navigator, pref);
    if (pref === "off") document.cookie = "mitasafi_analytics=off; Path=/";
    else
      Object.defineProperty(navigator, pref, {
        configurable: true,
        value: pref === "doNotTrack" ? "1" : true,
      });
    try {
      const { getByRole } = render(
        <>
          <ProviderTouchView providerId={providerId} metric="profile_view" />
          <ProviderContactLink
            providerId={providerId}
            metric="call_intent"
            href="tel:+254700000000"
          >
            Call
          </ProviderContactLink>
        </>,
      );
      fireEvent.click(getByRole("link", { name: "Call" }));
      expect(send).not.toHaveBeenCalled();
    } finally {
      if (previous) Object.defineProperty(navigator, pref, previous);
      else if (pref !== "off") Reflect.deleteProperty(navigator, pref);
    }
  },
);
