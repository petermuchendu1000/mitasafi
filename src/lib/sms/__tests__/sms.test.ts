/** @jest-environment node */
import { canonicalKenyanMobile, sendHashbackSms } from "../hashback";
import { sendOTP, sendSMS, smsConfigured } from "../index";

const env = process.env;
const oldFetch = global.fetch;
const transport = jest.fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>();

const phone = "+254712345678";
const body = "Your booking on Tuesday is confirmed.";

function reply(status: number, payload: unknown) {
  return Promise.resolve(
    new Response(JSON.stringify(payload), {
      status,
      headers: { "Content-Type": "application/json" },
    }),
  );
}

let logged: string[] = [];

beforeEach(() => {
  jest.resetAllMocks();
  logged = [];
  for (const channel of ["log", "warn", "error"] as const) {
    jest
      .spyOn(console, channel)
      .mockImplementation((...args: unknown[]) => logged.push(args.join(" ")));
  }
  process.env = {
    ...env,
    SMS_ENABLED: "true",
    HASHBACK_API_KEY: "test-key-not-a-real-credential",
  };
  global.fetch = transport as unknown as typeof fetch;
});

afterEach(() => {
  process.env = env;
  global.fetch = oldFetch;
  jest.restoreAllMocks();
});

describe("number handling", () => {
  it("accepts every form the gateway documents and normalises to 254", () => {
    for (const value of [
      "+254712345678",
      "254712345678",
      "0712345678",
      "0712 345 678",
      "+254 (712) 345-678",
    ])
      expect(canonicalKenyanMobile(value)).toBe("254712345678");
    expect(canonicalKenyanMobile("0112345678")).toBe("254112345678");
  });

  it("rejects what is not a Kenyan mobile", () => {
    for (const value of ["12345", "", "0812345678", "254812345678", "abc"])
      expect(canonicalKenyanMobile(value)).toBeNull();
  });
});

describe("when SMS is off or unconfigured", () => {
  it("reports failure instead of a delivery that did not happen", async () => {
    process.env = { ...env, SMS_ENABLED: "false" };
    const result = await sendSMS(phone, body);
    expect(result.success).toBe(false);
    expect(smsConfigured()).toBe(false);
    expect(transport).not.toHaveBeenCalled();
  });

  // A staging box holds a working key with the switch off. If the switch were
  // read after the key, that box would send charged texts to real people.
  it("stays off with a usable key when the switch is off", async () => {
    process.env = {
      ...env,
      SMS_ENABLED: "false",
      HASHBACK_API_KEY: "test-key-not-a-real-credential",
      SMS_SENDER_ID: "MITASAFI",
    };
    expect(smsConfigured()).toBe(false);
    expect((await sendSMS(phone, body)).success).toBe(false);
    expect((await sendOTP(phone, "482901")).success).toBe(false);
    expect(transport).not.toHaveBeenCalled();
  });

  it("reports failure when the key is missing", async () => {
    process.env = { ...env, SMS_ENABLED: "true" };
    expect((await sendSMS(phone, body)).success).toBe(false);
    expect(transport).not.toHaveBeenCalled();
  });

  it("never writes the number or the message to a log", async () => {
    process.env = { ...env, SMS_ENABLED: "false" };
    await sendSMS(phone, body);
    await sendOTP(phone, "482901");
    expect(logged.join("\n")).not.toMatch(/712345678|482901/);
    expect(logged.join("\n")).not.toContain(body);
  });
});

describe("a successful send", () => {
  it("reports success only with a gateway message id", async () => {
    transport.mockReturnValueOnce(
      reply(201, {
        success: true,
        id: "e3ff2f66e71a21a647bca309042e8694",
        to: "254712345678",
        status: "sent",
        units: 1,
        cost: 0.35,
      }),
    );
    const result = await sendSMS(phone, body);
    expect(result.success).toBe(true);
    expect(result.messageId).toBe("e3ff2f66e71a21a647bca309042e8694");

    const [url, init] = transport.mock.calls[0];
    expect(String(url)).toBe("https://api.hashback.co.ke/sms/send");
    expect(JSON.parse(String(init?.body))).toEqual({
      to: "254712345678",
      message: body,
    });
    expect(init?.redirect).toBe("error");
  });

  it("sends a registered sender id when one is configured", async () => {
    process.env = {
      ...env,
      SMS_ENABLED: "true",
      HASHBACK_API_KEY: "test-key-not-a-real-credential",
      SMS_SENDER_ID: "MITASAFI",
    };
    transport.mockReturnValueOnce(
      reply(200, { success: true, id: "abc", status: "queued", units: 1 }),
    );
    await sendSMS(phone, body);
    expect(JSON.parse(String(transport.mock.calls[0][1]?.body)).sender_id).toBe(
      "MITASAFI",
    );
  });
});

describe("a send that did not deliver", () => {
  // Confirmed against /sms/quote: an unusable number answers HTTP 200 with
  // success true, recipients 0 and no id. Trusting the flag would record a
  // delivery that never happened, which is the bug this module used to have.
  it("does not treat a success flag without an id as delivered", async () => {
    transport.mockReturnValueOnce(
      reply(200, { success: true, recipients: 0, invalid: ["254712345678"] }),
    );
    const result = await sendSMS(phone, body);
    expect(result.success).toBe(false);
    expect(result.uncertain).toBe(true);
  });

  it("treats an empty wallet as unsent and not charged", async () => {
    transport.mockReturnValueOnce(
      reply(402, {
        error: { code: "INSUFFICIENT_FUNDS", message: "Top up." },
      }),
    );
    const result = await sendSMS(phone, body);
    expect(result).toMatchObject({ success: false });
    expect(result.uncertain).toBeUndefined();
    expect(result.message).toContain("INSUFFICIENT_FUNDS");
  });

  it("treats a throttle as unsent so it can be sent later", async () => {
    transport.mockReturnValueOnce(
      reply(429, { error: { code: "RATE_LIMITED", message: "Slow down." } }),
    );
    expect((await sendSMS(phone, body)).uncertain).toBeUndefined();
  });

  it("treats no usable recipient as permanently failed", async () => {
    transport.mockReturnValueOnce(
      reply(400, { error: { code: "NO_RECIPIENTS", message: "None." } }),
    );
    const result = await sendSMS(phone, body);
    expect(result.success).toBe(false);
    expect(result.uncertain).toBeUndefined();
  });

  // Charging happens when the message is queued and there is no idempotency
  // key, so a timeout must not be reported as safe to retry.
  it("reports a timeout as uncertain rather than unsent", async () => {
    transport.mockRejectedValueOnce(new Error("timeout"));
    const result = await sendSMS(phone, body);
    expect(result.success).toBe(false);
    expect(result.uncertain).toBe(true);
  });

  it("reports a gateway fault as uncertain", async () => {
    transport.mockReturnValueOnce(reply(500, { message: "boom" }));
    expect((await sendSMS(phone, body)).uncertain).toBe(true);
  });

  it("refuses an unusable number and a long message without calling out", async () => {
    expect((await sendSMS("12345", body)).success).toBe(false);
    expect((await sendSMS(phone, "x".repeat(600))).success).toBe(false);
    expect(transport).not.toHaveBeenCalled();
  });

  it("keeps the number and the body out of every log it writes", async () => {
    for (const outcome of [
      () => reply(402, { error: { code: "INSUFFICIENT_FUNDS" } }),
      () => reply(500, { message: "boom" }),
      () => reply(400, { error: { code: "NO_RECIPIENTS" } }),
    ]) {
      transport.mockReturnValueOnce(outcome());
      await sendSMS(phone, body);
    }
    transport.mockRejectedValueOnce(new Error("timeout"));
    await sendSMS(phone, body);

    expect(logged.length).toBeGreaterThan(0);
    expect(logged.join("\n")).not.toMatch(/712345678/);
    expect(logged.join("\n")).not.toContain(body);
  });
});

describe("the transport on its own", () => {
  it("reports an unreadable acknowledgement as uncertain", async () => {
    const fetcher = jest
      .fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>()
      .mockReturnValueOnce(
        Promise.resolve(new Response("not json", { status: 200 })),
      );
    await expect(
      sendHashbackSms({ apiKey: "k" }, phone, body, fetcher as never),
    ).resolves.toEqual({
      outcome: "uncertain",
      reason: "unreadable_acknowledgement",
    });
  });

  // index.ts guards the number and the length too, but search-alerts and rent
  // notices call the transport directly, so it has to refuse on its own.
  it("refuses a number it cannot use without calling out", async () => {
    const fetcher = jest.fn<
      ReturnType<typeof fetch>,
      Parameters<typeof fetch>
    >();
    for (const value of ["12345", "+447700900000", "0812345678", ""])
      await expect(
        sendHashbackSms({ apiKey: "k" }, value, body, fetcher as never),
      ).resolves.toEqual({ outcome: "failed", reason: "unusable_number" });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("refuses an over-long or empty body without calling out", async () => {
    const fetcher = jest.fn<
      ReturnType<typeof fetch>,
      Parameters<typeof fetch>
    >();
    await expect(
      sendHashbackSms(
        { apiKey: "k" },
        phone,
        "x".repeat(600),
        fetcher as never,
      ),
    ).resolves.toEqual({ outcome: "failed", reason: "message_too_long" });
    await expect(
      sendHashbackSms({ apiKey: "k" }, phone, "   ", fetcher as never),
    ).resolves.toEqual({ outcome: "failed", reason: "empty_message" });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("reports an already-recorded request as uncertain, never as sent", async () => {
    const fetcher = jest
      .fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>()
      .mockReturnValueOnce(
        reply(409, { error: { code: "ALREADY_RECORDED" } }) as never,
      );
    await expect(
      sendHashbackSms({ apiKey: "k" }, phone, body, fetcher as never),
    ).resolves.toEqual({
      outcome: "uncertain",
      reason: "ALREADY_RECORDED",
    });
  });
});
