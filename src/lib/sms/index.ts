/**
 * Outgoing SMS for MitaSafi, delivered through Hashback.
 *
 * Environment:
 *   SMS_ENABLED        "true" to send. Anything else sends nothing.
 *   HASHBACK_API_KEY   Hashback API key.
 *   SMS_SENDER_ID      Optional registered sender. Omitted uses the account default.
 *
 * When SMS is off or unconfigured this reports failure. It used to log the
 * recipient's number and the whole message body to the server console and
 * return success, so a caller recorded a delivery that never happened and an
 * operator could read a stranger's phone number out of the logs. Both are
 * gone: a message is a success here only once the gateway holds it.
 *
 * Nothing in this module writes a phone number or a message body to a log.
 */

import {
  canonicalKenyanMobile,
  sendHashbackSms,
  smsMaxCharacters,
} from "./hashback";

export { smsMaxCharacters } from "./hashback";

export interface SMSResult {
  /** True only when Hashback has accepted and charged for the message. */
  success: boolean;
  /** Safe to log. Never contains the number or the body. */
  message: string;
  /** Hashback message id, for a delivery check against /sms/status. */
  messageId?: string;
  /**
   * True when the request may have been queued despite the error. Charging
   * happens at queue time and Hashback documents no idempotency key, so a
   * resend risks a second charge and a duplicate text.
   */
  uncertain?: boolean;
}

interface SMSConfig {
  enabled: boolean;
  apiKey: string;
  senderId?: string;
}

function getConfig(): SMSConfig {
  const senderId = process.env.SMS_SENDER_ID?.trim();
  return {
    enabled: process.env.SMS_ENABLED === "true",
    apiKey: process.env.HASHBACK_API_KEY?.trim() ?? "",
    senderId: senderId ? senderId : undefined,
  };
}

/** Whether a send would be attempted at all. */
export function smsConfigured(): boolean {
  const config = getConfig();
  return config.enabled && config.apiKey.length > 0;
}

/**
 * Send one SMS.
 *
 * @param to      Kenyan mobile number in any of `07…`, `2547…` or `+2547…`.
 * @param message Body, up to `smsMaxCharacters`.
 */
export async function sendSMS(to: string, message: string): Promise<SMSResult> {
  const config = getConfig();

  if (!config.enabled) return { success: false, message: "SMS is turned off." };
  if (!config.apiKey)
    return { success: false, message: "SMS is not configured." };
  if (!canonicalKenyanMobile(to))
    return { success: false, message: "Not a Kenyan mobile number." };
  if (message.trim().length > smsMaxCharacters)
    return { success: false, message: "Message is too long to send." };

  const dispatch = await sendHashbackSms(
    { apiKey: config.apiKey, senderId: config.senderId },
    to,
    message,
  );

  switch (dispatch.outcome) {
    case "accepted":
      return {
        success: true,
        message: `Queued with Hashback (${dispatch.units} unit${dispatch.units === 1 ? "" : "s"}).`,
        messageId: dispatch.id,
      };
    case "retry":
      console.error(`[sms] not sent, nothing charged: ${dispatch.reason}`);
      return { success: false, message: `SMS not sent (${dispatch.reason}).` };
    case "uncertain":
      console.error(`[sms] delivery unconfirmed: ${dispatch.reason}`);
      return {
        success: false,
        message: `SMS delivery unconfirmed (${dispatch.reason}).`,
        uncertain: true,
      };
    case "failed":
      console.error(`[sms] rejected: ${dispatch.reason}`);
      return { success: false, message: `SMS rejected (${dispatch.reason}).` };
  }
}

/**
 * Send a verification code.
 *
 * The shared Hashback sender is registered as promotional. Networks can delay
 * or drop promotional traffic and apply quiet hours to it, so a registered
 * transactional sender in SMS_SENDER_ID is what makes codes arrive reliably.
 */
export async function sendOTP(
  to: string,
  code: string,
  expiryMins: number = 5,
): Promise<SMSResult> {
  return sendSMS(
    to,
    `Your MitaSafi verification code is: ${code}. Valid for ${expiryMins} minutes. Do not share this code.`,
  );
}
