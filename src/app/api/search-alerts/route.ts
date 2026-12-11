import { after } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { createRateLimiter, getClientIp } from "@/lib/security/rate-limit";
import { SITE_URL } from "@/lib/site/urls";
import { findPlace } from "@/lib/site/places";
import { searchAlertLinksConfigured } from "@/lib/search-alerts/action-links";
import { sendSearchAlertConfirmation } from "@/lib/search-alerts/confirmation";
import {
  searchAlertEmailConfigured,
  searchAlertSmsConfigured,
} from "@/lib/search-alerts/delivery-provider";
import { savedSearchColumns } from "@/lib/search-alerts/view";

export const runtime = "nodejs";
const uuid = z.string().uuid();
const maxBody = 12_000;
const clientLimit = createRateLimiter({
  windowMs: 15 * 60_000,
  max: 18,
  name: "search-alert-requests",
});
const machineLimit = createRateLimiter({
  windowMs: 60_000,
  max: 180,
  name: "search-alert-machine",
});
const emailAddress = z
  .string()
  .trim()
  .max(254)
  .email()
  .transform((value) => value.toLowerCase());
const optionalPrice = z.number().int().min(0).max(2_147_483_647).nullish();
const optionalBedrooms = z.number().int().min(0).max(100).nullish();
const criterion = z.string().trim().min(1).max(100);
const alertRequest = z
  .object({
    name: z.string().trim().max(120).nullish(),
    email: z.union([emailAddress, z.literal("")]).nullish(),
    phone: z.string().trim().max(32).nullish(),
    frequency: z.enum(["instant", "daily", "weekly"]).optional(),
    notify_email: z.boolean().optional(),
    notify_sms: z.boolean().optional(),
    areas: z.array(criterion).max(25).nullish(),
    property_types: z.array(criterion).max(25).nullish(),
    bedrooms_min: optionalBedrooms,
    bedrooms_max: optionalBedrooms,
    price_min: optionalPrice,
    price_max: optionalPrice,
    verified_only: z.boolean().optional(),
    available_now: z.boolean().optional(),
    search_query: z.string().trim().max(160).nullish(),
    has_tour: z.boolean().optional(),
    browse_filters: z
      .object({
        area: criterion.optional(),
        location: z
          .string()
          .max(80)
          .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
          .refine((slug) => Boolean(findPlace(slug)))
          .optional(),
        currency: z.literal("KES").optional(),
        residential: z.boolean().optional(),
      })
      .strict()
      .nullish(),
    source: z
      .enum(["manual", "no_results", "unavailable_listing", "similar_search"])
      .optional(),
    source_listing_id: uuid.nullish(),
  })
  .refine(
    (value) =>
      (value.bedrooms_min == null ||
        value.bedrooms_max == null ||
        value.bedrooms_min <= value.bedrooms_max) &&
      (value.price_min == null ||
        value.price_max == null ||
        value.price_min <= value.price_max),
  );
const updateRequest = z.union([
  z.object({ is_active: z.boolean() }).strict(),
  z.object({ resend_confirmation: z.literal(true) }).strict(),
]);
const createdSchema = z.object({
  status: z.enum(["created", "duplicate", "rate_limited", "unavailable"]),
  id: uuid.optional(),
  email_confirmed: z.boolean().optional(),
  confirmation_requested: z.boolean().optional(),
});
const confirmationSchema = z.object({
  status: z.enum(["requested", "rate_limited", "unavailable"]),
  email: emailAddress.optional(),
});

function reply(data: object, status = 200, headers?: Record<string, string>) {
  return Response.json(data, {
    status,
    headers: { "Cache-Control": "no-store", ...headers },
  });
}
const unavailable = {
  error: "We couldn’t update the alert right now. Try again in a moment.",
};
const invalid = { error: "Check your alert details and try again." };
const limited = {
  error:
    "You’ve reached the alert limit. Wait and try again or remove an old alert.",
};
const required = { error: "Sign in to manage your alerts." };
const unknown = { error: "This alert is unavailable." };
const guestReceipt = {
  success: true,
  verified: false,
  confirmationRequired: true,
  confirmationSent: false,
};

function trustedBrowserRequest(request: Request) {
  const origin = request.headers.get("origin");
  const fetchSite = request.headers.get("sec-fetch-site");
  return (
    (!fetchSite || fetchSite === "same-origin") &&
    (!origin || origin === SITE_URL || origin === new URL(request.url).origin)
  );
}

async function boundedJson(request: Request): Promise<unknown> {
  if (
    Number(request.headers.get("content-length")) > maxBody ||
    request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !==
      "application/json"
  )
    return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let text = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return JSON.parse(text + decoder.decode()) as unknown;
      bytes += value.byteLength;
      if (bytes > maxBody) {
        await reader.cancel().catch(() => undefined);
        return null;
      }
      text += decoder.decode(value, { stream: true });
    }
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

function normalizePhone(input: string | undefined | null) {
  const clean = input
    ?.trim()
    .replace(/[\s()-]/g, "")
    .replace(/^0/, "+254")
    .replace(/^254/, "+254");
  return clean && /^\+254[17]\d{8}$/.test(clean) ? clean : null;
}

function timeConfirmed(value: string | null | undefined) {
  const time = value ? Date.parse(value) : NaN;
  return Number.isFinite(time) && time <= Date.now();
}

function criteriaList(values: string[] | null | undefined) {
  return values?.length ? [...new Set(values)].sort() : null;
}

export async function POST(request: Request) {
  if (!trustedBrowserRequest(request)) return reply(invalid, 403);
  if (
    !clientLimit.check(getClientIp(request.headers)).allowed ||
    !machineLimit.check("all").allowed
  ) {
    return reply(limited, 429, { "Retry-After": "900" });
  }
  const parsed = alertRequest.safeParse(await boundedJson(request));
  if (!parsed.success) return reply(invalid, 422);
  const value = parsed.data;

  try {
    const client = await createClient();
    const {
      data: { user },
      error: authError,
    } = await client.auth.getUser();
    if (authError && authError.name !== "AuthSessionMissingError")
      return reply(unavailable, 503);
    const email = value.notify_email === false ? null : value.email || null;
    const wantsSms = value.notify_sms === true;
    const verifiedPhone = timeConfirmed(user?.phone_confirmed_at)
      ? normalizePhone(user?.phone)
      : null;
    const phone =
      wantsSms &&
      searchAlertSmsConfigured() &&
      verifiedPhone &&
      (!value.phone || normalizePhone(value.phone) === verifiedPhone)
        ? verifiedPhone
        : null;
    if (wantsSms && !phone)
      return reply(
        {
          error:
            "SMS needs a verified account phone and an available SMS service. You can use email instead.",
        },
        422,
      );
    if (!email && !phone)
      return reply({ error: "Choose email or SMS to receive an alert." }, 422);
    if (
      !searchAlertLinksConfigured() ||
      (email && !searchAlertEmailConfigured())
    )
      return reply(unavailable, 503);

    const verifiedEmail =
      timeConfirmed(user?.email_confirmed_at) &&
      user?.email?.trim().toLowerCase() === email;
    const actor = user?.id ?? undefined;
    const admin = createAdminClient();
    const outcome = await admin
      .rpc("create_search_alert", {
        ...(actor && { p_actor_id: actor }),
        p_alert: {
          email,
          phone,
          name: value.name || null,
          frequency: value.frequency ?? "instant",
          notify_email: Boolean(email),
          notify_sms: Boolean(phone),
          areas: criteriaList(value.areas),
          property_types: criteriaList(value.property_types),
          bedrooms_min: value.bedrooms_min ?? null,
          bedrooms_max: value.bedrooms_max ?? null,
          price_min: value.price_min ?? null,
          price_max: value.price_max ?? null,
          verified_only: value.verified_only ?? false,
          available_now: value.available_now ?? false,
          search_query: value.search_query || null,
          has_tour: value.has_tour ?? false,
          browse_filters: value.browse_filters ?? null,
          source: value.source ?? "manual",
          source_listing_id: value.source_listing_id ?? null,
          email_confirmed_at: verifiedEmail
            ? (user?.email_confirmed_at ?? null)
            : null,
          sms_confirmed_at: phone ? (user?.phone_confirmed_at ?? null) : null,
        },
      })
      .abortSignal(AbortSignal.timeout(4_000));
    const created = createdSchema.safeParse(outcome.data);
    if (outcome.error || !created.success) return reply(unavailable, 503);
    const enrollment = created.data;
    if (enrollment.status === "rate_limited")
      return actor
        ? reply(limited, 429, { "Retry-After": "900" })
        : reply(guestReceipt, 202);
    const id = enrollment.id;
    if (enrollment.status === "unavailable" || !id)
      return reply(unavailable, 503);
    if (!actor) {
      if (
        email &&
        !enrollment.email_confirmed &&
        enrollment.confirmation_requested
      ) {
        after(async () => {
          if (!(await sendSearchAlertConfirmation(id, email)))
            console.warn("[Search alerts] Guest confirmation unavailable");
        });
      }
      return reply(guestReceipt, 202);
    }
    const confirmationRequired = Boolean(email && !enrollment.email_confirmed);
    let confirmationSent = false;
    if (email && confirmationRequired && enrollment.confirmation_requested) {
      confirmationSent = await sendSearchAlertConfirmation(id, email);
      if (!confirmationSent)
        return reply(
          {
            error:
              "Your alert is waiting for email confirmation. We couldn’t send the link. Try again in 15 minutes.",
          },
          503,
        );
    }
    return reply(
      {
        success: true,
        alert_id: id,
        verified: Boolean(phone || (email && !confirmationRequired)),
        confirmationRequired,
        confirmationSent,
      },
      enrollment.status === "created" ? 201 : 200,
    );
  } catch {
    return reply(unavailable, 503);
  }
}

export async function GET() {
  try {
    const client = await createClient();
    const {
      data: { user },
      error: authError,
    } = await client.auth.getUser();
    if (!user || authError) return reply(required, 401);
    const { data: alerts, error } = await client
      .from("search_alerts")
      .select(savedSearchColumns)
      .eq("user_id", user.id)
      .order("created_at", { ascending: false });
    if (error) return reply(unavailable, 503);
    const verifiedPhone = timeConfirmed(user.phone_confirmed_at)
      ? normalizePhone(user.phone)
      : null;
    return reply({
      alerts: alerts ?? [],
      smsAvailable: Boolean(
        verifiedPhone &&
        searchAlertSmsConfigured() &&
        searchAlertLinksConfigured(),
      ),
      verifiedPhone,
    });
  } catch {
    return reply(unavailable, 503);
  }
}

export async function PATCH(request: Request) {
  if (!trustedBrowserRequest(request)) return reply(invalid, 403);
  const id = uuid.safeParse(new URL(request.url).searchParams.get("id"));
  const change = updateRequest.safeParse(await boundedJson(request));
  if (!id.success || !change.success) return reply(invalid, 422);
  try {
    const client = await createClient();
    const {
      data: { user },
      error: authError,
    } = await client.auth.getUser();
    if (!user || authError) return reply(required, 401);
    const admin = createAdminClient();
    if ("resend_confirmation" in change.data) {
      const claim = await admin
        .rpc("request_search_alert_confirmation", {
          p_alert_id: id.data,
          p_actor_id: user.id,
        })
        .abortSignal(AbortSignal.timeout(4_000));
      const pending = confirmationSchema.safeParse(claim.data);
      if (claim.error || !pending.success) return reply(unavailable, 503);
      if (pending.data.status === "rate_limited")
        return reply(
          {
            error:
              "Give the current link a few minutes to arrive before requesting another.",
          },
          429,
          { "Retry-After": "900" },
        );
      if (pending.data.status !== "requested" || !pending.data.email)
        return reply(unknown, 404);
      if (!(await sendSearchAlertConfirmation(id.data, pending.data.email)))
        return reply(unavailable, 503);
      return reply({ confirmationRequired: true, confirmationSent: true });
    }
    let update = admin
      .from("search_alerts")
      .update({ is_active: change.data.is_active })
      .eq("id", id.data)
      .eq("user_id", user.id);
    if (change.data.is_active)
      update = update.or("notify_email.eq.true,notify_sms.eq.true");
    const { data: alert, error } = await update
      .select("id,is_active")
      .maybeSingle();
    if (error) return reply(unavailable, 503);
    return alert ? reply({ alert }) : reply(unknown, 404);
  } catch {
    return reply(unavailable, 503);
  }
}

export async function DELETE(request: Request) {
  if (!trustedBrowserRequest(request)) return reply(invalid, 403);
  const id = uuid.safeParse(new URL(request.url).searchParams.get("id"));
  if (!id.success) return reply(invalid, 422);
  try {
    const client = await createClient();
    const {
      data: { user },
      error: authError,
    } = await client.auth.getUser();
    if (!user || authError) return reply(required, 401);
    const { error } = await createAdminClient()
      .from("search_alerts")
      .delete()
      .eq("id", id.data)
      .eq("user_id", user.id);
    if (error) return reply(unavailable, 503);
    // Ownership is never inferred by the response. Repeated deletion stays safe.
    return new Response(null, {
      status: 204,
      headers: { "Cache-Control": "no-store" },
    });
  } catch {
    return reply(unavailable, 503);
  }
}
