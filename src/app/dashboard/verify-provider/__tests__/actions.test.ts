/** @jest-environment node */

import {
  completeIdentityVerification,
  discardVerificationDocument,
  sendPhoneOTP,
  uploadVerificationDocument,
  verifyPhoneOTP,
} from "../actions";

const rpc = jest.fn();
const sendOTP = jest.fn();
const notify = jest.fn();
const adminFrom = jest.fn();
const storageFrom = jest.fn();
const readProvider = jest.fn();

jest.mock("@/lib/cache/queries", () => ({
  getCachedRoles: () => ({
    roles: [{ role: "service_provider" }],
    error: null,
  }),
}));
jest.mock("@/lib/supabase/server", () => ({
  createClient: () => ({
    auth: { getUser: () => ({ data: { user: { id: "owner" } } }) },
    from: () => ({
      select: () => ({
        eq: () => ({ maybeSingle: () => readProvider() }),
      }),
    }),
  }),
}));
jest.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    rpc: (...args: unknown[]) => rpc(...args),
    from: (...args: unknown[]) => adminFrom(...args),
    storage: { from: (...args: unknown[]) => storageFrom(...args) },
  }),
}));
jest.mock("@/lib/sms", () => ({
  sendOTP: (...args: unknown[]) => sendOTP(...args),
}));
jest.mock("@/lib/notifications/triggers", () => ({
  notifyAdminNewVerificationSubmission: (...args: unknown[]) => notify(...args),
}));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));

const bookingId = "c8c2520d-a588-45c2-a2dd-40e2b46c6134";
const documentIds = [
  "9a219398-0541-4b63-9d1d-e0fdef4630ad",
  "102d090c-c8ad-4219-b64b-72d9b71e192c",
];
const verificationId = "7d2a9df9-1820-4626-9868-8219ba7ce331";

beforeEach(() => {
  jest.resetAllMocks();
  readProvider.mockResolvedValue({
    data: {
      id: "provider",
      business_type: "individual",
      account_status: "active",
      is_verified: false,
    },
  });
  notify.mockResolvedValue(undefined);
});

it("sends the database-issued code without returning it to the browser", async () => {
  rpc.mockResolvedValue({
    data: { success: true, otp: "012345", verification_id: verificationId },
  });
  sendOTP.mockResolvedValue({ success: true });

  await expect(sendPhoneOTP("+254 712 345 678", "owner")).resolves.toEqual({
    success: true,
  });
  expect(rpc).toHaveBeenCalledWith("request_phone_otp", {
    p_user_id: "owner",
    p_phone: "254712345678",
    p_expiry_minutes: 5,
  });
  expect(sendOTP).toHaveBeenCalledWith("+254712345678", "012345", 5);
});

it("verifies using the private atomic phone proof RPC", async () => {
  rpc.mockResolvedValue({ data: { success: true } });

  await expect(
    verifyPhoneOTP("012345", "+254712345678", "owner"),
  ).resolves.toEqual({ success: true });
  expect(rpc).toHaveBeenCalledWith("verify_provider_phone", {
    p_user_id: "owner",
    p_phone: "254712345678",
    p_code: "012345",
  });
  expect(adminFrom).not.toHaveBeenCalled();
});

it("does not send a code on behalf of another account", async () => {
  await expect(sendPhoneOTP("+254712345678", "other")).resolves.toMatchObject({
    success: false,
  });
  expect(rpc).not.toHaveBeenCalled();
  expect(sendOTP).not.toHaveBeenCalled();
});

it("stores a private draft under the owner and returns its document ID", async () => {
  const upload = jest.fn().mockResolvedValue({});
  const insert = jest.fn().mockReturnValue({
    select: () => ({ single: () => ({ data: { id: documentIds[0] } }) }),
  });
  storageFrom.mockReturnValue({ upload });
  adminFrom.mockReturnValue({ insert });
  const file = new File(["test"], "test.png", { type: "image/png" });

  await expect(
    uploadVerificationDocument("provider", "national_id", file, "owner"),
  ).resolves.toEqual({ success: true, documentId: documentIds[0] });
  const path = upload.mock.calls[0][0];
  expect(path).toMatch(/^owner\/national_id_[\da-f-]+\.png$/);
  expect(storageFrom).toHaveBeenCalledWith("provider-documents");
  expect(insert).toHaveBeenCalledWith({
    provider_id: "provider",
    document_type: "national_id",
    document_url: path,
    status: "draft",
  });
});

it("rejects a document upload to another provider", async () => {
  const file = new File(["test"], "test.png", { type: "image/png" });

  await expect(
    uploadVerificationDocument(
      "another-provider",
      "national_id",
      file,
      "owner",
    ),
  ).resolves.toMatchObject({ success: false });
  expect(storageFrom).not.toHaveBeenCalled();
});

it("removes only the owner’s matching private draft", async () => {
  const path = "owner/national_id_test.png";
  const remove = jest.fn().mockResolvedValue({ error: null });
  const deletion = {
    eq: jest.fn().mockReturnThis(),
    like: jest.fn().mockReturnThis(),
    select: jest.fn().mockReturnThis(),
    maybeSingle: jest.fn().mockResolvedValue({ data: { document_url: path } }),
  };
  adminFrom.mockReturnValue({ delete: () => deletion });
  storageFrom.mockReturnValue({ remove });

  await expect(
    discardVerificationDocument("provider", documentIds[0], "owner"),
  ).resolves.toEqual({ success: true });
  expect(deletion.eq).toHaveBeenCalledWith("id", documentIds[0]);
  expect(deletion.eq).toHaveBeenCalledWith("provider_id", "provider");
  expect(deletion.eq).toHaveBeenCalledWith("status", "draft");
  expect(deletion.like).toHaveBeenCalledWith("document_url", "owner/%");
  expect(remove).toHaveBeenCalledWith([path]);
});

it("restores the draft row when storage could not remove the file", async () => {
  const draft = {
    id: documentIds[0],
    document_type: "national_id",
    document_url: "owner/national_id_test.png",
    created_at: "2026-01-01T00:00:00.000Z",
  };
  const deletion = {
    eq: jest.fn().mockReturnThis(),
    like: jest.fn().mockReturnThis(),
    select: jest.fn().mockReturnThis(),
    maybeSingle: jest.fn().mockResolvedValue({ data: draft }),
  };
  const insert = jest.fn().mockResolvedValue({ error: null });
  adminFrom.mockReturnValue({ delete: () => deletion, insert });
  storageFrom.mockReturnValue({
    remove: jest.fn().mockResolvedValue({ error: { message: "Unavailable" } }),
  });

  await expect(
    discardVerificationDocument("provider", documentIds[0], "owner"),
  ).resolves.toMatchObject({ success: false });
  expect(insert).toHaveBeenCalledWith({
    ...draft,
    provider_id: "provider",
    status: "draft",
  });
});

it("submits exact document IDs with the originating booking", async () => {
  rpc.mockResolvedValue({ data: true });

  await expect(
    completeIdentityVerification("provider", documentIds, "owner", bookingId),
  ).resolves.toEqual({ success: true });
  expect(rpc).toHaveBeenCalledWith("submit_provider_verification", {
    p_provider_id: "provider",
    p_user_id: "owner",
    p_document_ids: documentIds,
    p_booking_id: bookingId,
  });
  expect(notify).toHaveBeenCalledTimes(1);
});

it("does not notify admin twice when the submission was already pending", async () => {
  rpc.mockResolvedValue({ data: false });

  await expect(
    completeIdentityVerification("provider", documentIds, "owner", bookingId),
  ).resolves.toEqual({ success: true });
  expect(notify).not.toHaveBeenCalled();
});
