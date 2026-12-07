// =============================================================================
// MITASAFI: M-PESA DARAJA API CLIENT (M6 + SI-4)
// =============================================================================
// Server-only library — imported by server actions in payments.ts.
// NOT a "use server" module itself (contains sync utility exports).
//
// Implements:
//   1. OAuth2 token acquisition (with in-memory cache)
//   2. STK Push (Lipa Na M-Pesa Online) — C2B payment initiation
//   3. STK Push Query — check transaction status
//   4. Callback body parsing
//
// Configuration: Loaded via mpesa-config.ts (Zod-validated env vars).
// Reference: https://developer.safaricom.co.ke/APIs/MpesaExpressSimulate
// =============================================================================

import { getMpesaConfig } from "@/lib/payments/mpesa-config";
import type {
  MpesaAuthResponse,
  MpesaStkPushRequest,
  MpesaStkPushResponse,
  MpesaStkQueryRequest,
  MpesaStkQueryResponse,
  MpesaStkCallback,
  MpesaCallbackMetadata,
} from "@/types/payments";

// =============================================================================
// OAuth TOKEN CACHE
// =============================================================================
// Tokens are valid for 3600s (1 hour). We cache with a 5-minute safety margin.

let cachedToken: string | null = null;
let tokenExpiresAt = 0;

/**
 * Outbound timeouts for the Daraja API.
 *
 * None of the three fetches below had a timeout. A fetch with no timeout on a
 * serverless platform does not fail -- it runs until the PLATFORM kills the
 * whole invocation, which is the worst possible outcome on a payment path:
 * the function dies mid-operation, after the STK prompt has reached the
 * customer's handset but before our row records the checkout id, leaving a
 * payment nothing can ever match a callback to.
 *
 * THE BUDGET THESE WERE DERIVED FROM DOES NOT EXIST ON THIS PLATFORM.
 *
 * This block used to read: "No maxDuration is set in vercel.json or any route,
 * so the budget is the Vercel platform default. Taken conservatively as 10s",
 * and sized the three timeouts to fit inside it (callback 3+5+~1=9s;
 * initiate 3+6+~1=10s).
 *
 * Production is Fly.io, not Vercel — verified from response headers on
 * mitasafi.com and from the running process (`node server.js`, a long-lived
 * server, not a per-request invocation). Fly applies no per-invocation HTTP
 * duration cap. Sources disagree on whether a 60s IDLE timeout still applies
 * and no current official page settles it, so the real deadline is UNKNOWN —
 * but it is not 10s, and 10s is far below even the most conservative reading.
 *
 * THE NUMBERS BELOW ARE DELIBERATELY LEFT UNCHANGED. Correct values must come
 * from measured Daraja latency, and there is none: M-Pesa has never been
 * configured in production (no MPESA_* variable is deployed), so not one
 * payment has run through this code. Picking new numbers from the same kind of
 * reasoning that produced the wrong ones would repeat the mistake.
 *
 * What the tightness costs, now that the catch block below distinguishes
 * states: an abort returns `indeterminate`, NOT `failed`. So a too-short
 * timeout strands a payment as pending and blocks the booking until an
 * operator resolves it. That is an operational burden, not a double charge.
 * Re-derive from real latency before changing them.
 */
const DARAJA_OAUTH_TIMEOUT_MS = 3_000;
const DARAJA_STK_PUSH_TIMEOUT_MS = 6_000;
const DARAJA_STATUS_QUERY_TIMEOUT_MS = 5_000;

/**
 * Get a valid Daraja OAuth2 access token.
 * Reuses cached token if it hasn't expired.
 */
export async function getAccessToken(): Promise<string> {
  const now = Date.now();
  if (cachedToken && now < tokenExpiresAt) {
    return cachedToken;
  }

  const config = getMpesaConfig();
  const credentials = Buffer.from(
    `${config.consumerKey}:${config.consumerSecret}`,
  ).toString("base64");

  const response = await fetch(
    `${config.baseUrl}/oauth/v1/generate?grant_type=client_credentials`,
    {
      method: "GET",
      headers: {
        Authorization: `Basic ${credentials}`,
      },
      // No cache — always get fresh when needed
      cache: "no-store",
      signal: AbortSignal.timeout(DARAJA_OAUTH_TIMEOUT_MS),
    },
  );

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`[M-Pesa] OAuth failed (${response.status}): ${text}`);
  }

  const data: MpesaAuthResponse = await response.json();
  cachedToken = data.access_token;
  // Expire 5 minutes early to avoid edge cases
  tokenExpiresAt = now + (parseInt(data.expires_in, 10) - 300) * 1000;

  return cachedToken;
}

// =============================================================================
// HELPERS
// =============================================================================

/**
 * Generate the Daraja timestamp in the format YYYYMMDDHHmmss.
 * Uses East Africa Time (Africa/Nairobi, UTC+3) as required by Safaricom.
 *
 * Uses Intl.DateTimeFormat for correct timezone handling without manual offset.
 */
export function generateTimestamp(): string {
  const formatter = new Intl.DateTimeFormat("en-KE", {
    timeZone: "Africa/Nairobi",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });

  const parts = formatter.formatToParts(new Date());
  const get = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((p) => p.type === type)?.value ?? "00";

  return `${get("year")}${get("month")}${get("day")}${get("hour")}${get("minute")}${get("second")}`;
}

/**
 * Generate the Daraja password.
 * Formula: Base64(Shortcode + Passkey + Timestamp)
 */
export function generatePassword(
  shortcode: string,
  passkey: string,
  timestamp: string,
): string {
  return Buffer.from(`${shortcode}${passkey}${timestamp}`).toString("base64");
}

/**
 * Normalize a Kenyan phone number to the 254XXXXXXXXX format.
 *
 * Accepts:
 *   - 0712345678   → 254712345678
 *   - +254712345678 → 254712345678
 *   - 254712345678  → 254712345678
 *   - 712345678     → 254712345678
 *
 * Throws on invalid format.
 */
export function normalizePhoneNumber(phone: string): string {
  // Strip whitespace, dashes, and plus sign
  const cleaned = phone.replace(/[\s\-+]/g, "");

  // Match various formats
  const match = cleaned.match(/^(?:254|0)?([17]\d{8})$/);
  if (!match) {
    throw new Error(
      `[M-Pesa] Invalid phone number: "${phone}". Expected format: 07XXXXXXXX, +254XXXXXXXX, or 254XXXXXXXX`,
    );
  }

  return `254${match[1]}`;
}

// =============================================================================
// STK PUSH (Lipa Na M-Pesa Online)
// =============================================================================

export interface StkPushParams {
  /** Amount in KES (whole number — M-Pesa doesn't support decimals). */
  amount: number;
  /** Customer phone number (any Kenyan format). */
  phoneNumber: string;
  /** Unique reference for this payment (e.g., booking ID prefix). */
  accountReference: string;
  /** Human-readable description shown to customer. */
  transactionDesc: string;
}

export interface StkPushResult {
  success: boolean;
  merchantRequestId?: string;
  checkoutRequestId?: string;
  customerMessage?: string;
  error?: string;
  /**
   * True when the request was DISPATCHED but we never read a verdict — an
   * abort/timeout, a dropped connection, a 5xx, or a malformed body after a
   * 200. In that state Safaricom may already have prompted the customer and
   * may already have taken the money.
   *
   * THE INVARIANT THIS EXISTS TO PROTECT: a booking_payments row may be moved
   * to `failed` only on positive evidence that no charge happened. Absence of
   * evidence is NOT evidence of absence. `failed` re-opens the booking for a
   * retry (initiatePayment accepts `payment_failed`) and releases
   * booking_payments_one_open_per_booking, so treating "we don't know" as
   * "it failed" is a double-charge path.
   *
   * A caller seeing `indeterminate` must leave the payment row `pending`,
   * where that unique index blocks a second charge until the row is resolved.
   */
  indeterminate?: boolean;
}

/**
 * Initiate an M-Pesa STK Push (Lipa Na M-Pesa Online).
 *
 * This triggers the payment prompt on the customer's phone.
 * The result comes asynchronously via the callback URL.
 */
export async function initiateStkPush(
  params: StkPushParams,
): Promise<StkPushResult> {
  let pushDispatched = false;
  try {
    const config = getMpesaConfig();
    const token = await getAccessToken();
    const timestamp = generateTimestamp();
    const password = generatePassword(
      config.shortcode,
      config.passkey,
      timestamp,
    );
    const phone = normalizePhoneNumber(params.phoneNumber);

    // M-Pesa only supports whole numbers
    const amount = Math.round(params.amount);
    if (amount < 1) {
      return { success: false, error: "Amount must be at least KES 1." };
    }
    if (amount > 150000) {
      return {
        success: false,
        error: "Amount exceeds M-Pesa transaction limit (KES 150,000).",
      };
    }

    const requestBody: MpesaStkPushRequest = {
      BusinessShortCode: config.shortcode,
      Password: password,
      Timestamp: timestamp,
      TransactionType: "CustomerPayBillOnline",
      Amount: amount,
      PartyA: phone,
      PartyB: config.shortcode,
      PhoneNumber: phone,
      CallBackURL: config.callbackUrl,
      AccountReference: params.accountReference.slice(0, 12), // Max 12 chars
      TransactionDesc: params.transactionDesc.slice(0, 13), // Max 13 chars
    };

    console.log("[M-Pesa] Initiating STK Push:", {
      phone,
      amount,
      reference: requestBody.AccountReference,
    });

    // Everything above this line cannot have charged anyone: config, OAuth and
    // the amount checks all happen before any request reaches Safaricom. Once
    // this flag is set, a thrown error can no longer be read as "nothing
    // happened" -- see `indeterminate` on StkPushResult.
    pushDispatched = true;

    const response = await fetch(
      `${config.baseUrl}/mpesa/stkpush/v1/processrequest`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(requestBody),
        cache: "no-store",
        signal: AbortSignal.timeout(DARAJA_STK_PUSH_TIMEOUT_MS),
      },
    );

    if (!response.ok) {
      const text = await response.text();
      console.error("[M-Pesa] STK Push HTTP error:", response.status, text);
      // 4xx is Safaricom refusing the request: it was understood and declined,
      // so nothing was charged. 5xx is Safaricom failing AFTER accepting it --
      // the prompt may already be on the handset, so this is unknown, not
      // failed.
      const serverSide = response.status >= 500;
      return {
        success: false,
        indeterminate: serverSide,
        error: serverSide
          ? "We could not confirm the payment request with M-Pesa."
          : `M-Pesa service error (${response.status}). Please try again.`,
      };
    }

    const data: MpesaStkPushResponse = await response.json();

    if (data.ResponseCode !== "0") {
      console.error("[M-Pesa] STK Push rejected:", data);
      return {
        success: false,
        error: data.ResponseDescription || "M-Pesa rejected the request.",
      };
    }

    console.log("[M-Pesa] STK Push initiated:", {
      checkoutRequestId: data.CheckoutRequestID,
      merchantRequestId: data.MerchantRequestID,
    });

    return {
      success: true,
      merchantRequestId: data.MerchantRequestID,
      checkoutRequestId: data.CheckoutRequestID,
      customerMessage: data.CustomerMessage,
    };
  } catch (err) {
    console.error("[M-Pesa] STK Push error:", err);
    // THE DEFECT THIS BRANCH USED TO HAVE: every throw was returned as a flat
    // `success: false`, which the caller recorded via fail_booking_payment. An
    // AbortSignal.timeout at 6s on a request Safaricom had already accepted
    // therefore marked a LIVE payment `failed`, which re-opened the booking and
    // invited the customer to pay a second time -- with the first charge
    // unmatchable forever, because CheckoutRequestID was never read.
    //
    // Before the timeouts existed the platform simply killed the invocation and
    // the row stayed `pending`. The timeout was the right change; returning its
    // abort as a refusal was not.
    return {
      success: false,
      indeterminate: pushDispatched,
      error: pushDispatched
        ? "We could not confirm the payment request with M-Pesa."
        : err instanceof Error
          ? err.message
          : "Failed to initiate M-Pesa payment.",
    };
  }
}

// =============================================================================
// STK PUSH QUERY (Check Transaction Status)
// =============================================================================

export interface StkQueryResult {
  success: boolean;
  resultCode?: string;
  resultDesc?: string;
  error?: string;
}

const unverifiedCheckoutStatus =
  "M-Pesa did not return a verified status for this checkout.";

function readCorrelatedStkStatus(
  payload: unknown,
  checkoutRequestId: string,
): StkQueryResult {
  if (
    typeof payload !== "object" ||
    payload === null ||
    !("CheckoutRequestID" in payload) ||
    payload.CheckoutRequestID !== checkoutRequestId ||
    !("ResponseCode" in payload) ||
    (payload.ResponseCode !== "0" && payload.ResponseCode !== 0) ||
    !("ResultCode" in payload)
  ) {
    return { success: false, error: unverifiedCheckoutStatus };
  }

  const resultCode =
    typeof payload.ResultCode === "number"
      ? String(payload.ResultCode)
      : payload.ResultCode;
  if (
    typeof resultCode !== "string" ||
    !/^\d+$/.test(resultCode) ||
    !Number.isSafeInteger(Number(resultCode))
  ) {
    return { success: false, error: unverifiedCheckoutStatus };
  }

  return {
    success: true,
    resultCode,
    resultDesc:
      "ResultDesc" in payload && typeof payload.ResultDesc === "string"
        ? payload.ResultDesc
        : undefined,
  };
}

/**
 * Query the status of a previously initiated STK Push.
 *
 * A strict check requires a result code and an accepted response for the same
 * checkout. It observes that checkout's status without settling the payment.
 */
export async function queryStkPushStatus(
  checkoutRequestId: string,
  options?: { requireMatchingCheckout?: boolean },
): Promise<StkQueryResult> {
  if (options?.requireMatchingCheckout && !checkoutRequestId.trim()) {
    return { success: false, error: unverifiedCheckoutStatus };
  }

  try {
    const config = getMpesaConfig();
    const token = await getAccessToken();
    const timestamp = generateTimestamp();
    const password = generatePassword(
      config.shortcode,
      config.passkey,
      timestamp,
    );

    const requestBody: MpesaStkQueryRequest = {
      BusinessShortCode: config.shortcode,
      Password: password,
      Timestamp: timestamp,
      CheckoutRequestID: checkoutRequestId,
    };

    const response = await fetch(
      `${config.baseUrl}/mpesa/stkpushquery/v1/query`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(requestBody),
        cache: "no-store",
        signal: AbortSignal.timeout(DARAJA_STATUS_QUERY_TIMEOUT_MS),
      },
    );

    if (!response.ok) {
      const text = await response.text();
      console.error("[M-Pesa] STK Query HTTP error:", response.status, text);
      return {
        success: false,
        error: `M-Pesa query error (${response.status}).`,
      };
    }

    const payload: unknown = await response.json();
    if (options?.requireMatchingCheckout) {
      return readCorrelatedStkStatus(payload, checkoutRequestId);
    }

    const data = payload as MpesaStkQueryResponse;
    return {
      success: true,
      resultCode: data.ResultCode,
      resultDesc: data.ResultDesc,
    };
  } catch (err) {
    console.error("[M-Pesa] STK Query error:", err);
    return {
      success: false,
      error: options?.requireMatchingCheckout
        ? unverifiedCheckoutStatus
        : err instanceof Error
          ? err.message
          : "Failed to query payment status.",
    };
  }
}

// =============================================================================
// CALLBACK PARSING
// =============================================================================

/**
 * Parse the STK Push callback body and extract metadata.
 *
 * Safaricom sends the callback as a POST with JSON body.
 * Metadata items include:
 *   - Amount
 *   - MpesaReceiptNumber
 *   - TransactionDate
 *   - PhoneNumber
 */
export function parseStkCallback(body: MpesaStkCallback): {
  success: boolean;
  checkoutRequestId: string;
  merchantRequestId: string;
  resultCode: number;
  resultDesc: string;
  metadata: MpesaCallbackMetadata | null;
} {
  const cb = body.Body.stkCallback;
  const isSuccess = cb.ResultCode === 0;

  let metadata: MpesaCallbackMetadata | null = null;

  if (isSuccess && cb.CallbackMetadata?.Item) {
    const items = cb.CallbackMetadata.Item;
    const getValue = (name: string): string | number | undefined =>
      items.find((i) => i.Name === name)?.Value;

    metadata = {
      amount: Number(getValue("Amount")) || 0,
      mpesaReceiptNumber: String(getValue("MpesaReceiptNumber") ?? ""),
      transactionDate: String(getValue("TransactionDate") ?? ""),
      phoneNumber: String(getValue("PhoneNumber") ?? ""),
    };
  }

  return {
    success: isSuccess,
    checkoutRequestId: cb.CheckoutRequestID,
    merchantRequestId: cb.MerchantRequestID,
    resultCode: cb.ResultCode,
    resultDesc: cb.ResultDesc,
    metadata,
  };
}
