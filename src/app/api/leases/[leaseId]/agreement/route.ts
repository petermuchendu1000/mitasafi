import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  LEASE_AGREEMENT_BUCKET,
  LEASE_AGREEMENT_MAX_BYTES,
  LEASE_AGREEMENT_MIME,
} from "@/lib/landlord/lease-agreement-path";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

type AgreementContext = { params: Promise<{ leaseId: string }> };

const privateHeaders = {
  "Cache-Control": "private, no-store, max-age=0",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
};

const shareResult = z.discriminatedUnion("status", [
  z.object({ status: z.literal("shared"), revision: z.string().uuid(), previous_path: z.string().nullable() }),
  z.object({ status: z.literal("not_found") }),
  z.object({ status: z.literal("missing_upload") }),
]);

function response(error: string, status: number) {
  return Response.json({ error }, { status, headers: privateHeaders });
}

function notFound() {
  return response("Lease agreement is unavailable.", 404);
}

function serviceUnavailable() {
  return response("Lease agreements are temporarily unavailable. Please try again.", 503);
}

function isLeaseObjectPath(path: string, leaseId: string) {
  const [parent, name, extra] = path.split("/");
  return parent === leaseId && !extra && Boolean(
    name?.endsWith(".pdf") && z.string().uuid().safeParse(name.slice(0, -4)).success,
  );
}

async function readPdf(request: Request) {
  if (request.headers.get("content-type") !== LEASE_AGREEMENT_MIME) {
    return response("Choose a PDF file.", 415);
  }

  const declaredSize = request.headers.get("content-length");
  if (declaredSize && Number(declaredSize) > LEASE_AGREEMENT_MAX_BYTES) {
    return response("Choose a PDF that is 8 MB or smaller.", 413);
  }
  if (!request.body) return response("Choose a PDF file.", 400);

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > LEASE_AGREEMENT_MAX_BYTES) {
        await reader.cancel().catch(() => {});
        return response("Choose a PDF that is 8 MB or smaller.", 413);
      }
      chunks.push(value);
    }
  } catch {
    return response("The upload was interrupted. Select the file and try again.", 400);
  } finally {
    reader.releaseLock();
  }

  if (declaredSize && Number(declaredSize) !== size) {
    return response("The upload was interrupted. Select the file and try again.", 400);
  }
  const bytes = Buffer.concat(chunks, size);
  if (!/^%PDF-[12]\.[0-9][\r\n]/.test(bytes.toString("latin1", 0, 9))) {
    return response("This file does not have a valid PDF header.", 415);
  }
  const trailer = bytes.toString("latin1", Math.max(0, bytes.length - 1024));
  if (!/%%EOF\s*$/.test(trailer)) {
    return response("This file does not contain a complete PDF.", 415);
  }
  return bytes;
}

export async function GET(_request: Request, { params }: AgreementContext) {
  const parsedId = z.string().uuid().safeParse((await params).leaseId);
  if (!parsedId.success) return notFound();
  const leaseId = parsedId.data.toLowerCase();

  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return response("Sign in to open a lease agreement.", 401);

    const admin = createAdminClient();
    const scope = { p_actor_id: user.id, p_lease_id: leaseId };
    const agreement = await admin.rpc("get_private_lease_agreement", scope);
    if (agreement.error) return serviceUnavailable();
    if (!agreement.data || !isLeaseObjectPath(agreement.data, leaseId)) return notFound();

    const storage = admin.storage.from(LEASE_AGREEMENT_BUCKET);
    let file = await storage.download(agreement.data);
    if (file.error || !file.data) {
      // A concurrent replacement can retire the first path during this read.
      const latest = await admin.rpc("get_private_lease_agreement", scope);
      if (latest.error) return serviceUnavailable();
      if (!latest.data || !isLeaseObjectPath(latest.data, leaseId)) return notFound();
      if (latest.data === agreement.data) return serviceUnavailable();
      file = await storage.download(latest.data);
      if (file.error || !file.data) return serviceUnavailable();
    }
    return new Response(file.data.stream(), {
      headers: {
        ...privateHeaders,
        "Content-Type": LEASE_AGREEMENT_MIME,
        "Content-Disposition": 'attachment; filename="mitasafi-lease-agreement.pdf"',
        "Content-Security-Policy": "default-src 'none'; sandbox",
      },
    });
  } catch {
    return serviceUnavailable();
  }
}

export async function POST(request: Request, { params }: AgreementContext) {
  const parsedId = z.string().uuid().safeParse((await params).leaseId);
  if (!parsedId.success) return notFound();
  const leaseId = parsedId.data.toLowerCase();

  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return response("Sign in to share a lease agreement.", 401);

    const lease = await supabase.from("leases").select("tenant_id, unit_id")
      .eq("id", leaseId).eq("landlord_id", user.id).maybeSingle();
    if (lease.error) return serviceUnavailable();
    if (!lease.data) return notFound();

    const pdf = await readPdf(request);
    if (pdf instanceof Response) return pdf;

    const admin = createAdminClient();
    const storage = admin.storage.from(LEASE_AGREEMENT_BUCKET);
    const objectId = randomUUID();
    const path = `${leaseId}/${objectId}.pdf`;
    const uploaded = await storage.upload(path, pdf, {
      contentType: LEASE_AGREEMENT_MIME,
      cacheControl: "0",
      upsert: false,
    });
    if (uploaded.error) return serviceUnavailable();

    const result = await admin.rpc("share_private_lease_agreement", {
      p_actor_id: user.id,
      p_lease_id: leaseId,
      p_tenant_id: lease.data.tenant_id,
      p_unit_id: lease.data.unit_id,
      p_object_id: objectId,
    });
    const share = shareResult.safeParse(result.data);
    // An interrupted RPC may have committed. Keep the object when the result
    // is uncertain so a shared agreement never points to a missing file.
    if (result.error || !share.success) return serviceUnavailable();
    if (share.data.status !== "shared") {
      await storage.remove([path]);
      return share.data.status === "not_found" ? notFound() : serviceUnavailable();
    }
    if (share.data.previous_path && isLeaseObjectPath(share.data.previous_path, leaseId)) {
      await storage.remove([share.data.previous_path]).catch(() => {});
    }
    return Response.json({ shared: true, revision: share.data.revision }, { headers: privateHeaders });
  } catch {
    return serviceUnavailable();
  }
}

const stopResult = z.discriminatedUnion("status", [
  z.object({ status: z.literal("stopped"), previous_path: z.string().nullable() }),
  z.object({ status: z.literal("not_found") }),
  z.object({ status: z.literal("changed") }),
]);

export async function DELETE(request: Request, { params }: AgreementContext) {
  const parsedId = z.string().uuid().safeParse((await params).leaseId);
  if (!parsedId.success) return notFound();
  const leaseId = parsedId.data.toLowerCase();

  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return response("Sign in to stop sharing a lease agreement.", 401);

    const match = request.headers.get("if-match")?.match(/^"([^"]+)"$/);
    const revision = z.string().uuid().safeParse(match?.[1]);
    if (!revision.success) return response("Refresh this page to see the latest agreement.", 428);

    const admin = createAdminClient();
    const result = await admin.rpc("stop_private_lease_agreement", {
      p_actor_id: user.id,
      p_lease_id: leaseId,
      p_revision: revision.data,
    });
    const stopped = stopResult.safeParse(result.data);
    if (result.error || !stopped.success) return serviceUnavailable();
    if (stopped.data.status === "not_found") return notFound();
    if (stopped.data.status === "changed") {
      return response("The agreement changed. Refresh this page before you stop sharing.", 409);
    }
    if (stopped.data.previous_path && isLeaseObjectPath(stopped.data.previous_path, leaseId)) {
      await admin.storage.from(LEASE_AGREEMENT_BUCKET).remove([stopped.data.previous_path]).catch(() => {});
    }
    return Response.json({ stopped: true }, { headers: privateHeaders });
  } catch {
    return serviceUnavailable();
  }
}
