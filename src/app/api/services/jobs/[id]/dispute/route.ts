import { getCachedUser } from "@/lib/cache/queries";
import {
  DISPUTE_PHOTO_LIMIT,
  DISPUTE_PHOTO_MAX_BYTES,
} from "@/lib/constants/disputes";
import { fileDispute } from "@/app/dashboard/bookings/[id]/dispute/actions";

const maxRequestBytes =
  DISPUTE_PHOTO_LIMIT * DISPUTE_PHOTO_MAX_BYTES + 128 * 1024;

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  function fail(error: string, status: number) {
    return Response.json({ success: false, error }, { status });
  }

  // Cross-origin forms cannot send this header. This route grants no CORS access.
  if (request.headers.get("x-mitasafi-request") !== "booking-issue") {
    return fail("Open your booking to send a report.", 403);
  }
  const { user } = await getCachedUser();
  if (!user) return fail("Sign in to send your report.", 401);

  const contentType = request.headers.get("content-type");
  if (!request.body || !contentType?.startsWith("multipart/form-data;")) {
    return fail("We couldn’t read the report. Please try again.", 400);
  }
  const sizeError = "The photos are too large to send together.";
  if (Number(request.headers.get("content-length")) > maxRequestBytes) {
    return fail(sizeError, 413);
  }

  // Bound the body even when the sender does not supply Content-Length.
  let bytes = 0;
  const body = request.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        bytes += chunk.byteLength;
        if (bytes > maxRequestBytes) {
          controller.error(new Error(sizeError));
          return;
        }
        controller.enqueue(chunk);
      },
    }),
  );
  let form: FormData;
  try {
    form = await new Response(body, {
      headers: { "Content-Type": contentType },
    }).formData();
  } catch {
    return bytes > maxRequestBytes
      ? fail(sizeError, 413)
      : fail("We couldn’t read the report. Please try again.", 400);
  }

  const { id } = await params;
  form.set("bookingId", id);
  const result = await fileDispute(form);
  return Response.json(result, { status: result.success ? 201 : 400 });
}
