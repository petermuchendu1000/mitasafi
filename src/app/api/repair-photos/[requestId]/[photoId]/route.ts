import { z } from "zod";
import {
  listAuthorizedRepairPhotos,
  privateRepairPhotoHeaders,
  repairPhotoActor,
  repairPhotoMissing,
  repairPhotoReply,
  repairPhotoUnavailable,
  repairPhotoUuid,
} from "@/lib/repairs/repair-photo-access";
import {
  isRepairPhotoJpeg,
  prepareRepairPhoto,
  readRepairPhotoInput,
  repairPhotoOutputMaxBytes,
} from "@/lib/repairs/repair-photo-image";
import {
  repairPhotoLimit,
  repairPhotoMaxBytes,
  repairPhotoTypes,
} from "@/lib/repairs/photos";
import { trustedBrowserRequest } from "@/lib/security/browser-json";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const routeParams = z.object({
  requestId: repairPhotoUuid,
  photoId: repairPhotoUuid,
});

type RouteContext = { params: Promise<{ requestId: string; photoId: string }> };

const addResult = z.object({
  status: z.enum([
    "created",
    "existing",
    "not_eligible",
    "conflict",
    "limit",
    "invalid",
    "unavailable",
  ]),
});
const removeResult = z.object({
  status: z.enum(["removed", "not_eligible", "unavailable"]),
});

function photoScope(
  actorId: string,
  { requestId, photoId }: z.infer<typeof routeParams>,
) {
  return { p_actor_id: actorId, p_request_id: requestId, p_photo_id: photoId };
}

function tooManyPhotos() {
  return repairPhotoReply(
    { error: `Add up to ${repairPhotoLimit} photos per repair.` },
    409,
  );
}

export async function PUT(request: Request, { params }: RouteContext) {
  const parsed = routeParams.safeParse(await params);
  if (!parsed.success || !trustedBrowserRequest(request))
    return repairPhotoMissing();
  const contentType = request.headers
    .get("content-type")
    ?.split(";")[0]
    .trim()
    .toLowerCase();
  if (
    !repairPhotoTypes.some((accepted) => contentType === accepted) ||
    !contentType
  ) {
    return repairPhotoReply(
      { error: "Choose a JPG, PNG, or WebP photo." },
      415,
    );
  }

  try {
    const actor = await repairPhotoActor();
    if (!actor) return repairPhotoMissing();
    const list = await listAuthorizedRepairPhotos(actor, parsed.data.requestId);
    if (!list) return repairPhotoMissing();

    // A retry of an existing upload may still succeed on a closed or full repair.
    const isRetry = list.photos.some(
      (photo) => photo.id === parsed.data.photoId && photo.canRemove,
    );
    if (!isRetry) {
      if (!list.canAttach) return repairPhotoMissing();
      if (list.slotsRemaining === 0) return tooManyPhotos();
    }

    const input = await readRepairPhotoInput(request, repairPhotoMaxBytes);
    if (input.status === "too_large") {
      return repairPhotoReply({ error: "Choose a photo up to 5 MB." }, 413);
    }
    if (input.status === "invalid") {
      return repairPhotoReply(
        { error: "The photo couldn’t be read. Select it again." },
        400,
      );
    }

    const photo = await prepareRepairPhoto(input.data, contentType);
    if (!photo) {
      return repairPhotoReply(
        { error: "Choose a readable, still JPG, PNG, or WebP photo." },
        422,
      );
    }

    const { data, error } = await createAdminClient().rpc("add_repair_photo", {
      ...photoScope(actor, parsed.data),
      p_bytes_base64: photo.data.toString("base64"),
      p_width: photo.width,
      p_height: photo.height,
    });
    if (error) throw error;
    const { status } = addResult.parse(data);
    switch (status) {
      case "created":
      case "existing":
        return repairPhotoReply(
          { photoId: parsed.data.photoId },
          status === "created" ? 201 : 200,
        );
      case "conflict":
        return repairPhotoReply(
          {
            error:
              "This photo changed. Remove it from the upload list and choose it again.",
          },
          409,
        );
      case "limit":
        return tooManyPhotos();
      case "not_eligible":
        return repairPhotoMissing();
      case "invalid":
        return repairPhotoReply(
          { error: "This photo couldn’t be saved. Choose another photo." },
          422,
        );
      case "unavailable":
        return repairPhotoUnavailable();
    }
  } catch {
    return repairPhotoUnavailable();
  }
}

export async function GET(request: Request, { params }: RouteContext) {
  const parsed = routeParams.safeParse(await params);
  if (!parsed.success || !trustedBrowserRequest(request))
    return repairPhotoMissing();
  try {
    const actor = await repairPhotoActor();
    if (!actor) return repairPhotoMissing();
    const { data, error } = await createAdminClient().rpc(
      "get_repair_photo",
      photoScope(actor, parsed.data),
    );
    if (error) throw error;
    if (data === null) return repairPhotoMissing();
    if (
      typeof data !== "string" ||
      data.length > repairPhotoOutputMaxBytes * 2
    ) {
      return repairPhotoUnavailable();
    }
    const bytes = Buffer.from(data, "base64");
    if (bytes.length > repairPhotoOutputMaxBytes || !isRepairPhotoJpeg(bytes)) {
      return repairPhotoUnavailable();
    }
    return new Response(Uint8Array.from(bytes), {
      headers: {
        ...privateRepairPhotoHeaders,
        "Content-Type": "image/jpeg",
        "Content-Disposition": "inline",
      },
    });
  } catch {
    return repairPhotoUnavailable();
  }
}

export async function DELETE(request: Request, { params }: RouteContext) {
  const parsed = routeParams.safeParse(await params);
  if (!parsed.success || !trustedBrowserRequest(request))
    return repairPhotoMissing();
  try {
    const actor = await repairPhotoActor();
    if (!actor) return repairPhotoMissing();
    const { data, error } = await createAdminClient().rpc(
      "remove_repair_photo",
      photoScope(actor, parsed.data),
    );
    if (error) throw error;
    const { status } = removeResult.parse(data);
    if (status === "not_eligible") return repairPhotoMissing();
    if (status === "unavailable") return repairPhotoUnavailable();
    return new Response(null, {
      status: 204,
      headers: privateRepairPhotoHeaders,
    });
  } catch {
    return repairPhotoUnavailable();
  }
}
