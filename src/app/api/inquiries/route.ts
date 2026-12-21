/**
 * Inquiries API Route
 *
 * POST /api/inquiries
 *
 * Creates an inquiry (lead) - works for BOTH public and authenticated users.
 * No login required to contact a landlord.
 */

import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import {
  classifyInquirySession,
  hasSupabaseAuthCookie,
} from "@/lib/supabase/inquiry-session";
import { sendInquiryNotification } from "@/lib/email";
import { toE164Kenyan, whatsappLink } from "@/lib/listings/phone";
import {
  contactRevealLimiter,
  getClientIp,
  inquiryLimiter,
  rateLimitResponse,
} from "@/lib/security/rate-limit";

interface InquiryRequestBody {
  listing_id: string;
  /** Required for compatibility; the listing row remains authoritative. */
  landlord_id: string;
  property_id?: string;
  // Contact info
  name: string;
  email?: string | null;
  phone?: string | null;
  // Inquiry details
  message?: string;
  request_viewing?: boolean;
  preferred_viewing_time?: string | null;
  preferred_viewing_day?: string | null;
  /**
   * Ignored. Attribution comes only from a verified session; this remains
   * in the type because the listing page still sends it.
   */
  user_id?: string | null;
  // Source tracking
  source?: string;
  /**
   * Set by the "Show contact" button on the listing page. The lead is written
   * exactly as it would be for any other enquiry; the only difference is that
   * the response then carries the landlord's number.
   *
   * This is the whole contact gate. The listing page only ever holds a mask
   * (see landlordContactFacts in lib/listings/get-listing.ts), so the number
   * cannot be read out of the page source: it exists nowhere in the browser
   * until this route has recorded who asked for it.
   */
  reveal_contact?: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasValidInquiryBodyTypes(body: Record<string, unknown>): boolean {
  const optionalString = (value: unknown) =>
    value === undefined || value === null || typeof value === "string";
  const optionalBoolean = (value: unknown) =>
    value === undefined || value === null || typeof value === "boolean";

  // Missing required fields are handled below to preserve their specific 400
  // responses. This guard only prevents runtime type errors and truthy non-
  // boolean values from reaching the contact-reveal branch.
  return (
    optionalString(body.listing_id) &&
    optionalString(body.landlord_id) &&
    optionalString(body.property_id) &&
    optionalString(body.name) &&
    optionalString(body.email) &&
    optionalString(body.phone) &&
    optionalString(body.message) &&
    optionalBoolean(body.request_viewing) &&
    optionalString(body.preferred_viewing_time) &&
    optionalString(body.preferred_viewing_day) &&
    optionalString(body.user_id) &&
    optionalString(body.source) &&
    optionalBoolean(body.reveal_contact)
  );
}

/**
 * The landlord's number, for a request that has earned it.
 *
 * Read with the service-role client because no client-reachable view carries a
 * phone, and returned only after the lead row exists. Degrades to nulls rather
 * than throwing: a failed reveal should leave the enquiry recorded.
 */
async function revealLandlordContact(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  adminSupabase: any,
  landlordId: string,
): Promise<{ phone: string | null; whatsapp: string | null }> {
  try {
    const { data } = await adminSupabase
      .from("profiles")
      .select("phone")
      .eq("id", landlordId)
      .maybeSingle();
    const raw = (data as { phone: string | null } | null)?.phone ?? null;
    return { phone: toE164Kenyan(raw), whatsapp: whatsappLink(raw) };
  } catch (error) {
    console.error("[Inquiries API] Contact reveal failed:", error);
    return { phone: null, whatsapp: null };
  }
}

export async function POST(request: NextRequest) {
  try {
    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch (error) {
      console.error("[Inquiries API] Invalid JSON body:", error);
      return NextResponse.json(
        { error: "Invalid JSON body" },
        { status: 400 },
      );
    }

    // Throttle on the client IP, BEFORE anything else and before any branch
    // that can return a phone number.
    //
    // The hourly check further down counts prior rows matching the enquirer's
    // submitted phone. That value is chosen by the caller, so varying it gives
    // every request a fresh quota, and this route is unauthenticated by design.
    // Together that made the reveal path scriptable: walk the public listing
    // ids with a different phone string each time and collect every landlord's
    // number. Keying on a position the caller cannot prepend to is the fix, and
    // getClientIp already resolves it from the header fly-proxy writes.
    //
    // Both checks run before the listing lookup so that an invalid id costs the
    // caller quota too; otherwise probing is free.
    const clientIp = getClientIp(request.headers);

    const inquiryQuota = inquiryLimiter.check(clientIp);
    if (!inquiryQuota.allowed) {
      return rateLimitResponse(inquiryQuota);
    }

    if (!isRecord(rawBody) || !hasValidInquiryBodyTypes(rawBody)) {
      return NextResponse.json(
        { error: "Invalid request body" },
        { status: 400 },
      );
    }
    const body = rawBody as unknown as InquiryRequestBody;

    if (body.reveal_contact) {
      const revealQuota = contactRevealLimiter.check(clientIp);
      if (!revealQuota.allowed) {
        // No lead row is written on a throttled reveal. Recording it would
        // leave the table-filling half of the same abuse wide open.
        return rateLimitResponse(revealQuota);
      }
    }

    // The enquirer's own phone number used to be logged here. It is personal
    // data belonging to someone who has not asked for it to be stored in a log
    // aggregator, so only the listing id is recorded now.
    console.log(
      "[Inquiries API] Received request for listing:",
      body.listing_id,
    );

    // Validate required fields
    if (!body.listing_id) {
      return NextResponse.json(
        { error: "Listing ID is required" },
        { status: 400 },
      );
    }

    if (!body.landlord_id) {
      return NextResponse.json(
        { error: "Landlord ID is required" },
        { status: 400 },
      );
    }

    // Phone is REQUIRED (email is optional)
    if (!body.phone?.trim()) {
      return NextResponse.json(
        { error: "Phone number is required" },
        { status: 400 },
      );
    }

    // Validate email format if provided
    if (body.email?.trim() && !body.email.includes("@")) {
      return NextResponse.json(
        { error: "Please provide a valid email address" },
        { status: 400 },
      );
    }

    // API routes bypass src/proxy.ts, so this route must validate the session
    // itself. Cookie presence distinguishes a true no-cookie guest from a
    // presented but invalid/terminated session when getUser returns
    // AuthSessionMissingError. Never turn a thrown or returned validation
    // error into a guest: that would write an unattributed lead and could
    // reveal the landlord's contact after a failed validation.
    const authCookiePresent = hasSupabaseAuthCookie(
      request.cookies.getAll().map(({ name }) => name),
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
    );

    let senderId: string | null = null;
    try {
      const sessionClient = await createClient();
      const { data: session, error: sessionError } =
        await sessionClient.auth.getUser();
      const classification = classifyInquirySession({
        cookiePresent: authCookiePresent,
        user: session?.user ?? null,
        error: sessionError ?? null,
      });

      if (classification.kind === "verified") {
        senderId = classification.userId;
      } else if (classification.kind === "guest") {
        senderId = null;
      } else {
        const unavailable = classification.kind === "unavailable";
        return NextResponse.json(
          {
            error: unavailable
              ? "We could not verify your session. Please try again."
              : "Your session is invalid or has expired. Please sign in again.",
          },
          { status: unavailable ? 503 : 401 },
        );
      }
    } catch (error) {
      console.error("[Inquiries API] Session validation failed:", error);
      return NextResponse.json(
        { error: "We could not verify your session. Please try again." },
        { status: 503 },
      );
    }

    // Use admin client to verify listing (bypasses RLS for reliable check)
    console.log("[Inquiries API] Creating admin client...");
    const adminSupabase = createAdminClient();
    console.log(
      "[Inquiries API] Admin client created, querying listing:",
      body.listing_id,
    );

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: listingData, error: listingError } = await (
      adminSupabase as any
    )
      .from("listings")
      .select("id, landlord_id, title, area, status, intent, inquiries_count")
      .eq("id", body.listing_id)
      .single();

    if (listingError) {
      console.log("[Inquiries API] Listing lookup error:", listingError.code);
    }

    interface ListingResult {
      id: string;
      landlord_id: string;
      title: string;
      area: string;
      status: string;
      intent: "rent" | "sale" | null;
      inquiries_count: number;
    }

    const listing = listingData as ListingResult | null;

    if (listingError || !listing) {
      console.error("Listing query failed:", {
        listing_id: body.listing_id,
        error: listingError?.message || "No listing found",
        code: listingError?.code,
      });
      return NextResponse.json({ error: "Listing not found" }, { status: 404 });
    }

    if (listing.status !== "active") {
      return NextResponse.json(
        { error: "This listing is no longer accepting inquiries" },
        { status: 400 },
      );
    }

    // Purchase enquiries go through the private Find My Home team-lead flow.
    // Keep this legacy rental endpoint closed even if an older client posts
    // directly to it; the database trigger is the final independent guard.
    if ((listing.intent ?? "rent") !== "rent") {
      return NextResponse.json(
        { error: "Use the purchase enquiry form for this property" },
        { status: 400 },
      );
    }

    // Only a verified session user can trigger the own-listing rejection.
    if (senderId && senderId === listing.landlord_id) {
      return NextResponse.json(
        { error: "You cannot inquire on your own listing" },
        { status: 400 },
      );
    }

    // Rate limiting check for the same contact on same listing (1 per hour)
    const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();

    // A reveal request from someone who already left their details on this
    // listing in the last hour is not spam, it is the same person coming back
    // to the number they already earned -- a phone that locked up for an hour
    // after one tap would read as a broken button. So the rate limit still
    // stops a second lead row being written, but the number is still returned.
    if (body.reveal_contact) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data: alreadyAsked, error: alreadyAskedError } = await (
        adminSupabase as any
      )
        .from("inquiries")
        .select("id")
        .eq("listing_id", body.listing_id)
        .eq("phone", body.phone)
        .gte("created_at", oneHourAgo)
        .limit(1);

      if (alreadyAskedError) {
        console.error(
          "[Inquiries API] Repeat reveal lookup failed:",
          alreadyAskedError.code,
        );
        return NextResponse.json(
          { error: "We could not verify recent inquiries. Please try again." },
          { status: 503 },
        );
      }

      if (alreadyAsked && alreadyAsked.length > 0) {
        const contact = await revealLandlordContact(
          adminSupabase,
          listing.landlord_id,
        );
        return NextResponse.json({
          success: true,
          inquiry_id: alreadyAsked[0].id,
          message: "Contact details unlocked",
          landlord_phone: contact.phone,
          landlord_whatsapp: contact.whatsapp,
        });
      }
    }

    // Check by email if provided
    if (body.email) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data: existingByEmail, error: existingByEmailError } = await (
        adminSupabase as any
      )
        .from("inquiries")
        .select("id")
        .eq("listing_id", body.listing_id)
        .eq("email", body.email)
        .gte("created_at", oneHourAgo)
        .limit(1);

      if (existingByEmailError) {
        console.error(
          "[Inquiries API] Email duplicate lookup failed:",
          existingByEmailError.code,
        );
        return NextResponse.json(
          { error: "We could not verify recent inquiries. Please try again." },
          { status: 503 },
        );
      }

      if (existingByEmail && existingByEmail.length > 0) {
        return NextResponse.json(
          {
            error:
              "You've already sent an inquiry recently. Please wait before sending another.",
          },
          { status: 429 },
        );
      }
    }

    // Check by phone if provided
    if (body.phone) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data: existingByPhone, error: existingByPhoneError } = await (
        adminSupabase as any
      )
        .from("inquiries")
        .select("id")
        .eq("listing_id", body.listing_id)
        .eq("phone", body.phone)
        .gte("created_at", oneHourAgo)
        .limit(1);

      if (existingByPhoneError) {
        console.error(
          "[Inquiries API] Phone duplicate lookup failed:",
          existingByPhoneError.code,
        );
        return NextResponse.json(
          { error: "We could not verify recent inquiries. Please try again." },
          { status: 503 },
        );
      }

      if (existingByPhone && existingByPhone.length > 0) {
        return NextResponse.json(
          {
            error:
              "You've already sent an inquiry recently. Please wait before sending another.",
          },
          { status: 429 },
        );
      }
    }

    // Derive name from email or phone if not provided
    const derivedName =
      body.name?.trim() ||
      (body.email ? body.email.split("@")[0] : null) ||
      (body.phone ? `User ${body.phone.slice(-4)}` : "Anonymous");

    // Create inquiry record
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: inquiry, error: insertError } = await (adminSupabase as any)
      .from("inquiries")
      .insert({
        listing_id: body.listing_id,
        landlord_id: listing.landlord_id,
        user_id: senderId,
        name: derivedName,
        email: body.email?.trim() || null,
        phone: body.phone || null,
        message: body.message?.trim() || null,
        request_viewing: body.request_viewing || false,
        preferred_viewing_time: body.preferred_viewing_time || null,
        preferred_viewing_day: body.preferred_viewing_day || null,
        source: body.source || "listing_page",
        status: "new",
      })
      .select("id")
      .single();

    if (insertError) {
      console.error("Error creating inquiry:", insertError);
      return NextResponse.json(
        { error: "Failed to send inquiry. Please try again." },
        { status: 500 },
      );
    }

    // Increment inquiries count on listing (fire and forget)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (adminSupabase as any)
      .from("listings")
      .update({ inquiries_count: (listing.inquiries_count || 0) + 1 })
      .eq("id", body.listing_id)
      .then(() => {});

    // The lead already exists, so notification-profile failures must not turn
    // its successful response into an outer 500. Email remains best-effort.
    let landlordData: {
      email?: string | null;
      full_name?: string | null;
    } | null = null;
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error: landlordProfileError } = await (adminSupabase as any)
        .from("profiles")
        .select("email, full_name")
        .eq("id", listing.landlord_id)
        .single();

      if (landlordProfileError) {
        console.error(
          "[Inquiries API] Landlord notification lookup failed:",
          landlordProfileError.code,
        );
      } else {
        landlordData = data;
      }
    } catch (error) {
      console.error(
        "[Inquiries API] Landlord notification lookup failed:",
        error,
      );
    }

    if (landlordData?.email) {
      sendInquiryNotification({
        landlordName: landlordData.full_name || "Landlord",
        landlordEmail: landlordData.email,
        inquirerName: derivedName,
        inquirerEmail: body.email?.trim() || null,
        inquirerPhone: body.phone || null,
        listingTitle: listing.title,
        listingArea: listing.area || "Nairobi",
        listingId: body.listing_id,
        message: body.message?.trim() || null,
        requestViewing: body.request_viewing || false,
        preferredTime: body.preferred_viewing_time || null,
        preferredDay: body.preferred_viewing_day || null,
      }).catch((err) => {
        console.error("[Inquiry] Failed to send email notification:", err);
      });
    }

    const contact = body.reveal_contact
      ? await revealLandlordContact(adminSupabase, listing.landlord_id)
      : null;

    return NextResponse.json({
      success: true,
      inquiry_id: inquiry.id,
      message: contact
        ? "Contact details unlocked"
        : "Inquiry sent successfully",
      ...(contact
        ? {
            landlord_phone: contact.phone,
            landlord_whatsapp: contact.whatsapp,
          }
        : {}),
    });
  } catch (error) {
    console.error("Inquiry API error:", error);
    return NextResponse.json(
      { error: "An unexpected error occurred" },
      { status: 500 },
    );
  }
}
