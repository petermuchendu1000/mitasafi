/** @jest-environment node */

import { DELETE, GET, POST } from "./route";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { LEASE_AGREEMENT_MAX_BYTES } from "@/lib/landlord/lease-agreement-path";

jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));
jest.mock("@/lib/supabase/server", () => ({ createClient: jest.fn() }));

const leaseId = "d12a38c4-0980-434c-9db5-d056ad2a0bfe";
const otherLease = "14ad2886-279b-4120-86a1-0d02e974de86";
const firstPath = `${leaseId}/459778ee-25ec-4690-a4d3-c6d22ba16919.pdf`;
const nextPath = `${leaseId}/477eafdf-b714-4a9e-99ed-6d9619be442b.pdf`;
const revision = "3275677d-5cf8-41b3-958a-576bcdf00c6c";
const url = `https://mitasafi.invalid/api/leases/${leaseId}/agreement`;
const context = { params: Promise.resolve({ leaseId }) };
const pdf = "%PDF-1.7\nfixture\n%%EOF";

const rpc = jest.fn();
const download = jest.fn();
const remove = jest.fn();
const upload = jest.fn();
const fromStorage = jest.fn(() => ({ download, remove, upload }));
const query = { select: jest.fn(), eq: jest.fn(), maybeSingle: jest.fn() };
const getUser = jest.fn();
const owner = { id: "owner" };

function postPdf(body = pdf, headers: HeadersInit = { "Content-Type": "application/pdf" }) {
  return POST(new Request(url, { method: "POST", headers, body }), context);
}

beforeEach(() => {
  jest.resetAllMocks();
  fromStorage.mockReturnValue({ download, remove, upload });
  jest.mocked(createAdminClient).mockReturnValue({
    rpc, storage: { from: fromStorage },
  } as unknown as ReturnType<typeof createAdminClient>);
  jest.mocked(createClient).mockResolvedValue({
    auth: { getUser }, from: jest.fn(() => query),
  } as unknown as Awaited<ReturnType<typeof createClient>>);
  getUser.mockResolvedValue({ data: { user: owner }, error: null });
  query.select.mockReturnValue(query);
  query.eq.mockReturnValue(query);
  query.maybeSingle.mockResolvedValue({ data: { tenant_id: "tenant", unit_id: "unit" } });
  download.mockResolvedValue({ data: new Blob([pdf]) });
  upload.mockResolvedValue({ data: {} });
  remove.mockResolvedValue({ data: [] });
});

it("uses only the exact actor and lease before returning PDF bytes with private headers", async () => {
  rpc.mockResolvedValue({ data: firstPath });
  const result = await GET(new Request(url), context);

  expect(rpc).toHaveBeenCalledWith("get_private_lease_agreement", {
    p_actor_id: owner.id, p_lease_id: leaseId,
  });
  expect(result.status).toBe(200);
  expect(result.headers.get("Content-Disposition")).toBe('attachment; filename="mitasafi-lease-agreement.pdf"');
  expect(result.headers.get("Cache-Control")).toContain("private, no-store");
  expect(result.headers.get("Content-Type")).toBe("application/pdf");
  expect(result.headers.get("Location")).toBeNull();
  expect(await result.text()).toBe(pdf);
});

it("does not look in private storage if the actor is absent or the path is for another lease", async () => {
  getUser.mockResolvedValueOnce({ data: { user: null } });
  expect((await GET(new Request(url), context)).status).toBe(401);
  expect(rpc).not.toHaveBeenCalled();
  rpc.mockResolvedValueOnce({ data: null }).mockResolvedValueOnce({
    data: firstPath.replace(leaseId, otherLease),
  });
  expect((await GET(new Request(url), context)).status).toBe(404);
  expect((await GET(new Request(url), context)).status).toBe(404);
  expect(fromStorage).not.toHaveBeenCalled();
});

it("rechecks the same actor when an in-flight read loses a file to replacement", async () => {
  rpc.mockResolvedValueOnce({ data: firstPath }).mockResolvedValueOnce({ data: nextPath });
  download.mockResolvedValueOnce({ error: true });
  expect((await GET(new Request(url), context)).status).toBe(200);
  expect(download.mock.calls).toEqual([[firstPath], [nextPath]]);
});

it("leaves storage untouched for unauthorized leases and malformed or oversize PDFs", async () => {
  query.maybeSingle.mockResolvedValueOnce({ data: null });
  expect((await postPdf()).status).toBe(404);
  expect(query.eq).toHaveBeenCalledWith("landlord_id", owner.id);
  expect((await postPdf("<html>example</html>")).status).toBe(415);
  expect((await postPdf("%PDF-1.7\ninterrupted upload")).status).toBe(415);
  expect((await postPdf(pdf, { "Content-Type": "text/plain" })).status).toBe(415);
  expect((await postPdf(pdf, {
    "Content-Type": "application/pdf", "Content-Length": String(LEASE_AGREEMENT_MAX_BYTES + 1),
  })).status).toBe(413);
  expect((await postPdf(pdf.padEnd(LEASE_AGREEMENT_MAX_BYTES + 1, " "))).status).toBe(413);
  expect(fromStorage).not.toHaveBeenCalled();
});

it("publishes the validated object and deletes only the prior path returned by the scoped RPC", async () => {
  rpc.mockResolvedValue({ data: { status: "shared", revision, previous_path: firstPath } });
  const result = await postPdf();
  expect(result.status).toBe(200);
  expect(await result.json()).toEqual({ shared: true, revision });
  const [path, bytes, options] = upload.mock.calls[0];
  const objectId = path.split("/")[1].slice(0, -4);
  expect(path).toBe(`${leaseId}/${objectId}.pdf`);
  expect(bytes.toString()).toBe(pdf);
  expect(options).toEqual({ contentType: "application/pdf", cacheControl: "0", upsert: false });
  expect(rpc).toHaveBeenCalledWith("share_private_lease_agreement", {
    p_actor_id: owner.id, p_lease_id: leaseId, p_tenant_id: "tenant", p_unit_id: "unit",
    p_object_id: objectId,
  });
  expect(remove).toHaveBeenCalledWith([firstPath]);
});

it("cleans up an explicitly rejected scope without deleting an ambiguously committed upload", async () => {
  rpc.mockResolvedValueOnce({ data: { status: "not_found" } })
    .mockResolvedValueOnce({ data: null, error: { message: "lost response" } });

  expect((await postPdf()).status).toBe(404);
  expect(remove).toHaveBeenCalledWith([upload.mock.calls[0][0]]);
  expect((await postPdf()).status).toBe(503);
  expect(remove).toHaveBeenCalledTimes(1);
});

function stopPdf(ifMatch?: string) {
  const headers = ifMatch ? { "If-Match": ifMatch } : undefined;
  return DELETE(new Request(url, { method: "DELETE", headers }), context);
}

it("requires an authenticated actor and a single exact share revision before revoking", async () => {
  getUser.mockResolvedValueOnce({ data: { user: null } });
  expect((await stopPdf('"' + revision + '"')).status).toBe(401);
  expect((await stopPdf()).status).toBe(428);
  expect((await stopPdf("*")).status).toBe(428);
  expect(rpc).not.toHaveBeenCalled();
  expect(remove).not.toHaveBeenCalled();
});

it("leaves storage untouched after stale or unauthorized revocation", async () => {
  rpc.mockResolvedValueOnce({ data: { status: "changed" } })
    .mockResolvedValueOnce({ data: { status: "not_found" } });
  expect((await stopPdf('"' + revision + '"')).status).toBe(409);
  expect((await stopPdf('"' + revision + '"')).status).toBe(404);
  expect(remove).not.toHaveBeenCalled();
});

it("removes only the retired file and safely repeats the same stop request", async () => {
  rpc.mockResolvedValueOnce({ data: { status: "stopped", previous_path: firstPath } })
    .mockResolvedValueOnce({ data: { status: "stopped", previous_path: null } });
  const result = await stopPdf('"' + revision + '"');
  expect(result.status).toBe(200);
  expect(await result.json()).toEqual({ stopped: true });
  expect(rpc).toHaveBeenCalledWith("stop_private_lease_agreement", {
    p_actor_id: owner.id, p_lease_id: leaseId, p_revision: revision,
  });
  expect((await stopPdf('"' + revision + '"')).status).toBe(200);
  expect(remove.mock.calls).toEqual([[[firstPath]]]);
});
