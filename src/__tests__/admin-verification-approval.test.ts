import { requireAdmin } from "@/lib/identity/require-admin";
import { approveVerification } from "@/lib/services/admin-verification";
import { createSignedUrl } from "@/lib/storage/signed-url";
import { createAdminClient } from "@/lib/supabase/admin";

jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/identity/require-admin");
jest.mock("@/lib/storage/signed-url");
jest.mock("@/lib/supabase/admin");
jest.mock("@/lib/notifications/triggers", () => ({
  notifyProviderVerificationApproved: jest.fn(),
  notifyProviderVerificationRejected: jest.fn(),
}));

const submittedAt = "2026-12-06T10:00:00.000Z";

function mockApproval(status = "pending") {
  const rpc = jest.fn();
  const docs = jest.fn().mockReturnValue({
    select: () => ({
      eq: () => ({
        eq: async () => ({
          data: [{ document_url: "provider-user/national_id.png" }],
          error: null,
        }),
      }),
    }),
  });
  jest
    .mocked(requireAdmin)
    .mockResolvedValue({ userId: "admin-id", error: null });
  jest.mocked(createAdminClient).mockReturnValue({
    rpc,
    from: (table: string) =>
      table === "provider_documents"
        ? docs()
        : {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: {
                    user_id: "provider-user",
                    business_name: "Juja Home Care",
                    provider_verification_reviews: {
                      booking_id: null,
                      status,
                      submitted_at: submittedAt,
                    },
                  },
                  error: null,
                }),
              }),
            }),
          },
  } as unknown as ReturnType<typeof createAdminClient>);
  return { rpc, docs };
}

beforeEach(() => {
  jest.clearAllMocks();
});

it("keeps the decision pending when a private document cannot be signed", async () => {
  const { rpc } = mockApproval();
  jest.mocked(createSignedUrl).mockResolvedValue(null);
  await expect(
    approveVerification("provider-id", submittedAt),
  ).resolves.toMatchObject({
    success: false,
    error: expect.stringContaining("document is unavailable"),
  });
  expect(createSignedUrl).toHaveBeenCalledWith(
    "provider-documents",
    "provider-user/national_id.png",
  );
  expect(rpc).not.toHaveBeenCalled();
});

it("does not reopen a case decided since the reviewer loaded it", async () => {
  const { rpc, docs } = mockApproval("approved");
  await expect(
    approveVerification("provider-id", submittedAt),
  ).resolves.toMatchObject({
    success: false,
    error: expect.stringContaining("review has changed"),
  });
  expect(docs).not.toHaveBeenCalled();
  expect(rpc).not.toHaveBeenCalled();
});
