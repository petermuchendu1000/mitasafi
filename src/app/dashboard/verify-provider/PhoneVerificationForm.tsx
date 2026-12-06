"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { sendPhoneOTP, verifyPhoneOTP } from "./actions";

interface PhoneVerificationFormProps {
  initialPhone: string | null;
  userId: string;
}

const codeLength = 6;
const resendDelay = 60;

const inputClassName =
  "block min-h-12 w-full rounded-lg border border-gray-300 px-4 py-2.5 text-base text-gray-900 focus:border-teal-600 focus:ring-2 focus:ring-teal-600 aria-[invalid=true]:border-red-500";
const submitClassName =
  "action-primary min-h-12 w-full rounded-lg px-4 py-2.5 font-semibold disabled:cursor-not-allowed disabled:opacity-50";

function formatKenyanPhone(value: string): string {
  const digits = value.replace(/\D/g, "");
  if (digits.startsWith("0")) return `+254${digits.slice(1)}`;
  if (digits.startsWith("7") || digits.startsWith("1")) return `+254${digits}`;
  return digits ? `+${digits}` : "";
}

function formatPhoneDisplay(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  return /^254\d{9}$/.test(digits)
    ? `+${digits.slice(0, 3)} ${digits.slice(3, 6)} ${digits.slice(6, 9)} ${digits.slice(9)}`
    : phone;
}

export function PhoneVerificationForm({
  initialPhone,
  userId,
}: PhoneVerificationFormProps) {
  const router = useRouter();
  const [step, setStep] = useState<"phone" | "otp" | "success">("phone");
  const [displayPhone, setDisplayPhone] = useState(() =>
    initialPhone ? formatPhoneDisplay(formatKenyanPhone(initialPhone)) : "",
  );
  const [otp, setOtp] = useState("");
  const [pending, setPending] = useState<"send" | "resend" | "verify" | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  const [countdown, setCountdown] = useState(0);
  const otpInput = useRef<HTMLInputElement>(null);

  const phone = formatKenyanPhone(displayPhone);
  const canResend = step === "otp" && countdown === 0;

  useEffect(() => {
    if (countdown <= 0 || step !== "otp") return;
    const timer = setTimeout(() => setCountdown(countdown - 1), 1000);
    return () => clearTimeout(timer);
  }, [countdown, step]);

  useEffect(() => {
    if (step === "otp") otpInput.current?.focus();
  }, [step]);

  async function requestCode(action: "send" | "resend") {
    if (pending || (action === "resend" && !canResend)) return;
    if (!/^\+254\d{9}$/.test(phone)) {
      setError("Enter a Kenyan phone number, for example 0712 345 678.");
      return;
    }

    setPending(action);
    setError(null);
    setOtp("");

    try {
      const result = await sendPhoneOTP(phone, userId);
      if (!result.success) {
        setError(result.error || "Couldn’t send the code. Try again.");
        return;
      }

      setStep("otp");
      setCountdown(resendDelay);
      if (action === "resend") otpInput.current?.focus();
    } catch {
      setError("Couldn’t send the code. Try again.");
    } finally {
      setPending(null);
    }
  }

  async function verifyCode(code: string) {
    if (pending || code.length !== codeLength) return;

    setPending("verify");
    setError(null);

    try {
      const result = await verifyPhoneOTP(code, phone, userId);
      if (!result.success) {
        setError(result.error || "Invalid verification code.");
        setOtp("");
        otpInput.current?.focus();
        return;
      }

      setStep("success");
      router.refresh();
    } catch {
      setError("Couldn’t verify the code. Try again.");
    } finally {
      setPending(null);
    }
  }

  if (step === "phone") {
    return (
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          void requestCode("send");
        }}
      >
        <div>
          <label
            htmlFor="phone"
            className="mb-1.5 block text-sm font-medium text-gray-900"
          >
            Phone number
          </label>
          <input
            id="phone"
            type="tel"
            value={displayPhone}
            onChange={(event) => {
              setDisplayPhone(event.target.value.replace(/[^\d+\s]/g, ""));
              setError(null);
            }}
            className={inputClassName}
            placeholder="0712 345 678"
            autoComplete="tel"
            aria-describedby={error ? "phone-error" : undefined}
            aria-invalid={Boolean(error)}
            readOnly={Boolean(pending)}
          />
        </div>

        {error && (
          <p id="phone-error" role="alert" className="text-sm text-red-700">
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={Boolean(pending) || !phone}
          className={submitClassName}
        >
          {pending === "send" ? "Sending…" : "Send code"}
        </button>
      </form>
    );
  }

  if (step === "success") {
    return (
      <p role="status" className="text-sm text-gray-700">
        Phone verified. Loading document upload…
      </p>
    );
  }

  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        void verifyCode(otp);
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3">
        <p id="otp-destination" className="text-sm text-gray-600">
          Code sent to{" "}
          <span className="font-medium text-gray-900">
            {formatPhoneDisplay(phone)}
          </span>
        </p>
        <button
          type="button"
          disabled={Boolean(pending)}
          onClick={() => {
            setError(null);
            setStep("phone");
          }}
          className="min-h-11 text-sm font-semibold text-teal-700 hover:underline disabled:opacity-50"
        >
          Change number
        </button>
      </div>

      <div>
        <label
          htmlFor="phone-otp"
          className="mb-1.5 block text-sm font-medium text-gray-900"
        >
          6-digit code
        </label>
        <input
          id="phone-otp"
          ref={otpInput}
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          value={otp}
          onChange={(event) => {
            const code = event.target.value
              .replace(/\D/g, "")
              .slice(0, codeLength);
            if (code === otp) return;

            setOtp(code);
            setError(null);
            if (code.length === codeLength) void verifyCode(code);
          }}
          className={`${inputClassName} font-mono tracking-widest`}
          aria-describedby={
            error ? "otp-destination otp-error" : "otp-destination"
          }
          aria-invalid={Boolean(error)}
          readOnly={Boolean(pending)}
        />
      </div>

      {error && (
        <p id="otp-error" role="alert" className="text-sm text-red-700">
          {error}
        </p>
      )}

      <button
        type="submit"
        disabled={Boolean(pending) || otp.length !== codeLength}
        className={submitClassName}
      >
        {pending === "verify" ? "Verifying…" : "Verify phone"}
      </button>

      <div className="flex min-h-11 items-center justify-center text-sm text-gray-600">
        {canResend ? (
          <button
            type="button"
            onClick={() => void requestCode("resend")}
            disabled={Boolean(pending)}
            className="min-h-11 font-semibold text-teal-700 hover:underline disabled:opacity-50"
          >
            {pending === "resend" ? "Resending…" : "Resend code"}
          </button>
        ) : (
          <>Resend in {countdown}s</>
        )}
      </div>
    </form>
  );
}
