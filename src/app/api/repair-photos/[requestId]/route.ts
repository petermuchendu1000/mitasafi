import {
  listAuthorizedRepairPhotos,
  repairPhotoActor,
  repairPhotoMissing,
  repairPhotoReply,
  repairPhotoUnavailable,
  repairPhotoUuid,
} from "@/lib/repairs/repair-photo-access";
import { trustedBrowserRequest } from "@/lib/security/browser-json";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ requestId: string }> },
) {
  const id = repairPhotoUuid.safeParse((await params).requestId);
  if (!id.success || !trustedBrowserRequest(request))
    return repairPhotoMissing();
  try {
    const actor = await repairPhotoActor();
    if (!actor) return repairPhotoMissing();
    const list = await listAuthorizedRepairPhotos(actor, id.data);
    return list ? repairPhotoReply(list) : repairPhotoMissing();
  } catch {
    return repairPhotoUnavailable();
  }
}
