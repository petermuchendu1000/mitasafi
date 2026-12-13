import { getLeaseAgreementHref, readOwnedLeaseAgreementRevisions } from "./lease-agreements";
import { createAdminClient } from "@/lib/supabase/admin";

jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));

const leaseId = "892c7614-7caa-4fd4-9b83-952b2a17581d";
const legacy = "https://files.example.test/lease.pdf?view=lease";

const actor = "verified-actor";
const rpc = jest.fn();

beforeEach(() => {
  rpc.mockReset();
  jest.mocked(createAdminClient).mockReturnValue({ rpc } as unknown as ReturnType<typeof createAdminClient>);
});

it("prefers the authenticated first-party download over an existing legacy URL", async () => {
  rpc.mockResolvedValue({ data: [leaseId] });
  await expect(getLeaseAgreementHref(actor, leaseId, legacy))
    .resolves.toBe(`/api/leases/${leaseId}/agreement`);
  expect(rpc).toHaveBeenCalledWith("list_shared_lease_agreements", {
    p_actor_id: actor,
    p_lease_ids: [leaseId],
  });
});

it("preserves a previously shared HTTPS link when there is no private agreement", async () => {
  rpc.mockResolvedValue({ data: [] });
  await expect(getLeaseAgreementHref(actor, leaseId, legacy)).resolves.toBe(legacy);
});

it.each([
  "javascript:alert(1)",
  "https://admin:password@files.example.test/lease.pdf",
  "https://127.0.0.1/lease.pdf",
  "https://localhost/lease.pdf",
  "https://localhost./lease.pdf",
  "http://files.example.test/lease.pdf",
  "lease-documents/property/lease.pdf",
])("omits unsafe or unverified legacy value %s", async (value) => {
  rpc.mockResolvedValue({ data: [] });
  await expect(getLeaseAgreementHref(actor, leaseId, value)).resolves.toBeNull();
});

it("uses the verified owner actor to discover only their agreement revisions", async () => {
  const revision = "328933eb-c3e4-4957-863f-d2b5ab5eeb0c";
  rpc.mockResolvedValue({ data: { [leaseId]: revision } });
  await expect(readOwnedLeaseAgreementRevisions(actor, [leaseId]))
    .resolves.toEqual(new Map([[leaseId, revision]]));
  expect(rpc).toHaveBeenCalledWith("list_owned_lease_agreement_revisions", {
    p_actor_id: actor, p_lease_ids: [leaseId],
  });
});
