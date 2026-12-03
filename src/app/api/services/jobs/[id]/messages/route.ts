import { after, NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  getBookingMessages,
  getBookingParticipantRole,
  recordMessageReceipt,
} from "@/lib/services/messages";
import {
  canSendBookingMessage,
  chatMediaError,
  chatMediaLabel,
  CHAT_MEDIA_BUCKET,
  CHAT_TEXT_LIMIT,
  CHAT_VIDEO_LIMIT,
} from "@/lib/booking-chat";
import { notifyNewMessage } from "@/lib/notifications/triggers";

type Context = { params: Promise<{ id: string }> };
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const isoTime = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/;
const messageFields =
  "id, booking_id, sender_id, sender_role, message, is_read, read_at, created_at, delivered_at, attachment_mime";
const noCache = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
};

function failure(error: string, status: number) {
  return NextResponse.json({ error }, { status, headers: noCache });
}

async function authorize({ params }: Context) {
  const { id } = await params;
  if (!uuid.test(id)) return failure("Booking not found.", 404);
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return failure("Sign in to open messages.", 401);
  const participant = await getBookingParticipantRole(id, user.id);
  if (!participant.role || !participant.booking)
    return failure("You can’t open this conversation.", 403);
  return {
    id,
    userId: user.id,
    ...participant,
    role: participant.role,
    booking: participant.booking,
  };
}

export async function GET(request: NextRequest, context: Context) {
  try {
    const access = await authorize(context);
    if (access instanceof NextResponse) return access;

    const query = request.nextUrl.searchParams;
    const mediaId = query.get("media");
    if (mediaId) {
      if (!uuid.test(mediaId)) return failure("Attachment not found.", 404);
      const admin = createAdminClient();
      const { data } = await admin
        .from("booking_messages")
        .select("attachment_path")
        .eq("booking_id", access.id)
        .eq("id", mediaId)
        .maybeSingle();
      if (!data?.attachment_path?.startsWith(`${access.id}/`))
        return failure("Attachment not found.", 404);
      const { data: signed } = await admin.storage
        .from(CHAT_MEDIA_BUCKET)
        .createSignedUrl(data.attachment_path, 900);
      if (!signed?.signedUrl)
        return failure("Couldn’t open the attachment. Try again.", 503);
      return NextResponse.redirect(signed.signedUrl, { headers: noCache });
    }

    const size = Number(query.get("limit") ?? "50");
    const limit = Number.isInteger(size) && size > 0 ? Math.min(size, 100) : 50;
    const before = query.get("before") || undefined;
    const beforeId = query.get("beforeId") || undefined;
    if (
      (before &&
        (!isoTime.test(before) || !Number.isFinite(Date.parse(before)))) ||
      (beforeId && (!before || !uuid.test(beforeId)))
    )
      return failure("Invalid message cursor.", 400);
    const result = await getBookingMessages({
      bookingId: access.id,
      limit,
      before,
      beforeId,
    });
    if (result.error) return failure("Couldn’t load messages. Try again.", 503);
    return NextResponse.json(
      { messages: result.messages, hasMore: result.hasMore },
      { headers: noCache },
    );
  } catch (error) {
    console.error("[Messages] Read failed:", error);
    return failure("Couldn’t load messages. Try again.", 503);
  }
}

export async function PATCH(request: NextRequest, context: Context) {
  try {
    const access = await authorize(context);
    if (access instanceof NextResponse) return access;
    const receipt = await request.json().catch(() => null);
    if (
      (receipt?.state !== "delivered" && receipt?.state !== "read") ||
      !Array.isArray(receipt.ids) ||
      receipt.ids.length > 100 ||
      !receipt.ids.every(
        (id: unknown) => typeof id === "string" && uuid.test(id),
      )
    ) {
      return failure("Invalid receipt.", 400);
    }
    const saved = await recordMessageReceipt(
      access.id,
      access.userId,
      [...new Set<string>(receipt.ids)],
      receipt.state,
    );
    return saved
      ? new NextResponse(null, { status: 204, headers: noCache })
      : failure("Couldn’t record the receipt.", 503);
  } catch (error) {
    console.error("[Messages] Receipt failed:", error);
    return failure("Couldn’t record the receipt.", 503);
  }
}

async function parseMessage(request: NextRequest) {
  const multipart = request.headers
    .get("content-type")
    ?.startsWith("multipart/form-data");
  const maxBytes = multipart ? CHAT_VIDEO_LIMIT + 64 * 1024 : 40_000;
  const length = Number(request.headers.get("content-length"));
  if (length > maxBytes) return failure("This message is too large.", 413);

  // Bound streamed requests as well as requests with Content-Length.
  const reader = request.body?.getReader();
  if (!reader) return failure("Message is empty.", 400);
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let total = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      void reader.cancel().catch(() => {});
      return failure("This message is too large.", 413);
    }
    chunks.push(new Uint8Array(value));
  }
  const body = new Response(new Blob(chunks), { headers: request.headers });
  let id: unknown;
  let text: unknown;
  let file: File | null = null;
  if (multipart) {
    const data = await body.formData().catch(() => null);
    if (!data) return failure("Couldn’t read the attachment.", 400);
    id = data.get("id");
    text = data.get("message");
    const upload = data.get("file");
    if (!(upload instanceof File)) return failure("Choose an attachment.", 400);
    file = upload;
  } else {
    const data = await body.json().catch(() => null);
    id = data?.id;
    text = data?.message;
  }
  if (
    (id != null && (typeof id !== "string" || !uuid.test(id))) ||
    typeof text !== "string"
  ) {
    return failure("Invalid message.", 400);
  }
  const message = text.trim();
  if (!message && !file) return failure("Write a message or add a file.", 400);
  if (message.length > CHAT_TEXT_LIMIT)
    return failure("Keep messages under 5,000 characters.", 400);
  if (file) {
    const invalid = chatMediaError(file);
    if (invalid) return failure(invalid, 400);
  }
  return {
    id: typeof id === "string" ? id : crypto.randomUUID(),
    message,
    file,
  };
}

export async function POST(request: NextRequest, context: Context) {
  try {
    const access = await authorize(context);
    if (access instanceof NextResponse) return access;
    const input = await parseMessage(request);
    if (input instanceof NextResponse) return input;

    const admin = createAdminClient();
    const findSent = () =>
      admin
        .from("booking_messages")
        .select(messageFields)
        .eq("id", input.id)
        .eq("booking_id", access.id)
        .eq("sender_id", access.userId)
        .maybeSingle();
    const existing = await findSent();
    if (existing.error)
      return failure("Couldn’t send the message. Try again.", 503);
    if (existing.data)
      return NextResponse.json(
        { message: existing.data },
        { headers: noCache },
      );

    const recipientId =
      access.role === "customer"
        ? access.providerUserId
        : access.booking.customer_id;
    if (
      !recipientId ||
      recipientId === access.userId ||
      !canSendBookingMessage(access.booking.status)
    ) {
      return failure("Messaging is closed for this booking.", 409);
    }

    let path: string | null = null;
    if (input.file) {
      path = `${access.id}/${input.id}/${crypto.randomUUID()}`;
      const { error } = await admin.storage
        .from(CHAT_MEDIA_BUCKET)
        .upload(path, input.file, {
          contentType: input.file.type,
          upsert: false,
        });
      if (error)
        return failure("Couldn’t upload the attachment. Try again.", 503);
    }

    const { data, error } = await admin
      .from("booking_messages")
      .insert({
        id: input.id,
        booking_id: access.id,
        sender_id: access.userId,
        sender_role: access.role,
        message: input.message,
        attachment_path: path,
        attachment_mime: input.file?.type ?? null,
      })
      .select(messageFields)
      .single();

    if (error || !data) {
      const committed = await findSent();
      // A constraint violation confirms this attempt did not create the row.
      // Keep the file on an ambiguous transport result in case the row committed.
      if (path && error?.code?.startsWith("23")) {
        await admin.storage.from(CHAT_MEDIA_BUCKET).remove([path]);
      }
      if (committed.data)
        return NextResponse.json(
          { message: committed.data },
          { headers: noCache },
        );
      return failure("Couldn’t send the message. Try again.", 503);
    }

    after(async () => {
      try {
        const { data: profile } = await admin
          .from("profiles")
          .select("full_name")
          .eq("id", access.userId)
          .maybeSingle();
        await notifyNewMessage({
          recipientUserId: recipientId,
          recipientRole: access.role === "customer" ? "provider" : "customer",
          bookingId: access.id,
          senderName: profile?.full_name || "Someone",
          messagePreview: input.message || chatMediaLabel(input.file?.type),
        });
      } catch (error) {
        console.error("[Messages] Notification failed:", error);
      }
    });
    return NextResponse.json(
      { message: data },
      { status: 201, headers: noCache },
    );
  } catch (error) {
    console.error("[Messages] Send failed:", error);
    return failure("Couldn’t send the message. Try again.", 503);
  }
}
