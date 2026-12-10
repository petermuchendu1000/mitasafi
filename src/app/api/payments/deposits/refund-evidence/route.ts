import { timingSafeEqual } from "node:crypto";
import { applyDepositRefundEvidence } from "@/lib/payments/apply-deposit-refund-evidence";
import {
  decodeDepositRefundEvidenceSecret,
  depositRefundEvidence,
  depositRefundEvidenceMaxBytes,
  depositRefundEvidenceSignature,
} from "@/lib/payments/deposit-refund-evidence";
import { readPalplussWireBody } from "@/lib/payments/palpluss-wire";

export const runtime = "nodejs";

const maxClockSkewSeconds = 300;
const headers = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
};

function fail(status: number, code: string) {
  return Response.json({ code }, { status, headers });
}

function fresh(timestamp: string) {
  return (
    /^[1-9][0-9]{0,12}$/.test(timestamp) &&
    Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp)) <=
      maxClockSkewSeconds
  );
}

export async function POST(request: Request) {
  const url = new URL(request.url);
  const contentType = request.headers.get("content-type") ?? "";
  const contentLength = request.headers.get("content-length");
  if (
    url.search ||
    url.hash ||
    url.username ||
    url.password ||
    !/^application\/json(?:\s*;\s*charset\s*=\s*(?:utf-8|"utf-8"))?$/i.test(
      contentType,
    ) ||
    (contentLength !== null &&
      (!/^\d{1,10}$/.test(contentLength) ||
        Number(contentLength) > depositRefundEvidenceMaxBytes))
  ) {
    return fail(400, "invalid_request");
  }

  const timestamp = request.headers.get("x-deposit-refund-timestamp") ?? "";
  const signature = /^v1=([a-f0-9]{64})$/.exec(
    request.headers.get("x-deposit-refund-signature") ?? "",
  )?.[1];
  if (!signature || !fresh(timestamp)) return fail(401, "invalid_signature");
  const key = decodeDepositRefundEvidenceSecret(
    process.env.DEPOSIT_REFUND_EVIDENCE_SECRET ?? "",
  );
  if (!key) return fail(503, "evidence_unavailable");

  const raw = await readPalplussWireBody(
    request.body,
    depositRefundEvidenceMaxBytes,
  );
  if (!raw?.length) return fail(400, "invalid_request");
  const expected = depositRefundEvidenceSignature(key, timestamp, raw);
  if (
    !fresh(timestamp) ||
    !timingSafeEqual(expected, Buffer.from(signature, "hex"))
  )
    return fail(401, "invalid_signature");

  let body: unknown;
  try {
    body = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw));
  } catch {
    return fail(400, "invalid_request");
  }
  const verified = depositRefundEvidence.safeParse(body);
  if (!verified.success) return fail(400, "invalid_request");
  switch (await applyDepositRefundEvidence(verified.data)) {
    case "confirmed":
    case "duplicate":
      return new Response(null, { status: 204, headers });
    case "review":
      return fail(202, "evidence_under_review");
    case "unavailable":
      return fail(404, "authorization_unavailable");
    case "conflict":
      return fail(409, "evidence_conflict");
    case "invalid":
      return fail(400, "invalid_request");
    case null:
      return fail(503, "evidence_unavailable");
  }
}
