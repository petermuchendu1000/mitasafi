"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getCachedRoles } from "@/lib/cache/queries";
import { hasRole } from "@/lib/identity/roles";
import { notifyAdminNewVerificationSubmission } from "@/lib/notifications/triggers";
import { sendOTP } from "@/lib/sms";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

const verificationPath = "/dashboard/verify-provider";
const otpExpiryMinutes = 5;
const otpPattern = /^\d{6}$/;
const kenyanPhonePattern = /^254\d{9}$/;
const maxDocumentSize = 5 * 1024 * 1024;
const documentBucket = "provider-documents";
const unavailable = "Verification is unavailable for this provider account.";

const providerTypes = z.enum(["individual", "company"]);
const documentTypes = {
  individual: ["national_id", "selfie_with_id"],
  company: ["business_registration", "kra_certificate"],
};
const fileExtensions = new Map([
  ["image/jpeg", "jpg"],
  ["image/png", "png"],
  ["image/webp", "webp"],
  ["application/pdf", "pdf"],
]);
const uuid = z.string().uuid();
const otpResponse = z.object({
  success: z.boolean(),
  error: z.string().optional(),
  otp: z.string().regex(otpPattern).optional(),
  verification_id: uuid.optional(),
});

interface VerificationResult {
  success: boolean;
  error?: string;
}

interface DocumentUploadResult extends VerificationResult {
  documentId?: string;
}

async function getEligibleProvider(userId: string, providerId?: string) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user || user.id !== userId) return null;
  const { roles, error: rolesError } = await getCachedRoles();
  if (rolesError || !hasRole(roles, "service_provider")) return null;

  const { data: provider, error } = await supabase
    .from("service_providers")
    .select("id, business_type, account_status, is_verified")
    .eq("user_id", user.id)
    .maybeSingle();

  const providerType = providerTypes.safeParse(provider?.business_type);
  if (
    error ||
    !provider ||
    !providerType.success ||
    (providerId !== undefined && provider.id !== providerId) ||
    provider.is_verified ||
    provider.account_status === "suspended" ||
    provider.account_status === "deactivated"
  ) {
    return null;
  }

  return { user, provider, providerType: providerType.data };
}

function normalizePhone(phone: string) {
  return typeof phone === "string" ? phone.replace(/\D/g, "") : "";
}

export async function sendPhoneOTP(
  phone: string,
  userId: string,
): Promise<VerificationResult> {
  const cleanPhone = normalizePhone(phone);
  if (!kenyanPhonePattern.test(cleanPhone)) {
    return { success: false, error: "Enter a valid Kenyan phone number." };
  }

  try {
    if (!(await getEligibleProvider(userId))) {
      return { success: false, error: unavailable };
    }
    if (
      process.env.NODE_ENV === "production" &&
      process.env.SMS_ENABLED !== "true"
    ) {
      return {
        success: false,
        error: "Text verification is temporarily unavailable.",
      };
    }

    const admin = createAdminClient();
    const { data, error } = await admin.rpc("request_phone_otp", {
      p_user_id: userId,
      p_phone: cleanPhone,
      p_expiry_minutes: otpExpiryMinutes,
    });
    const response = otpResponse.safeParse(data);
    if (error || !response.success) {
      return { success: false, error: "Couldn’t create a code. Try again." };
    }
    const { otp, verification_id: verificationId } = response.data;
    if (!response.data.success || !otp || !verificationId) {
      return {
        success: false,
        error: response.data.error || "Couldn’t create a code. Try again.",
      };
    }

    const delivery = await sendOTP(`+${cleanPhone}`, otp, otpExpiryMinutes);
    if (!delivery.success) {
      await admin
        .from("phone_verifications")
        .update({ status: "expired" })
        .eq("id", verificationId)
        .eq("user_id", userId)
        .eq("status", "pending");
      return { success: false, error: "Couldn’t send the text. Try again." };
    }

    return { success: true };
  } catch {
    return { success: false, error: "Couldn’t send the text. Try again." };
  }
}

export async function verifyPhoneOTP(
  code: string,
  phone: string,
  userId: string,
): Promise<VerificationResult> {
  const cleanPhone = normalizePhone(phone);
  if (
    typeof code !== "string" ||
    !otpPattern.test(code) ||
    !kenyanPhonePattern.test(cleanPhone)
  ) {
    return { success: false, error: "Enter the six-digit verification code." };
  }

  try {
    if (!(await getEligibleProvider(userId))) {
      return { success: false, error: unavailable };
    }

    const admin = createAdminClient();
    const { data, error } = await admin.rpc("verify_provider_phone", {
      p_user_id: userId,
      p_phone: cleanPhone,
      p_code: code,
    });
    const response = otpResponse.safeParse(data);
    if (error || !response.success) {
      return { success: false, error: "Couldn’t verify the code. Try again." };
    }
    if (!response.data.success) {
      return {
        success: false,
        error: response.data.error || "Couldn’t verify the code. Try again.",
      };
    }

    revalidatePath(verificationPath);
    return { success: true };
  } catch {
    return { success: false, error: "Couldn’t verify the code. Try again." };
  }
}

export async function uploadVerificationDocument(
  providerId: string,
  documentType: string,
  file: File,
  userId: string,
): Promise<DocumentUploadResult> {
  try {
    const context = await getEligibleProvider(userId, providerId);
    if (!context) return { success: false, error: unavailable };
    if (!documentTypes[context.providerType].includes(documentType)) {
      return {
        success: false,
        error: "This document isn’t required for your provider account.",
      };
    }
    if (!(file instanceof File) || !file.size || file.size > maxDocumentSize) {
      return { success: false, error: "Choose a file under 5 MB." };
    }
    const extension = fileExtensions.get(file.type);
    if (
      !extension ||
      (documentType === "selfie_with_id" && extension === "pdf")
    ) {
      return {
        success: false,
        error:
          documentType === "selfie_with_id"
            ? "Choose a JPG, PNG or WebP image."
            : "Choose a JPG, PNG, WebP or PDF file.",
      };
    }

    const admin = createAdminClient();
    const storage = admin.storage.from(documentBucket);
    const path = `${context.user.id}/${documentType}_${randomUUID()}.${extension}`;
    const { error: uploadError } = await storage.upload(path, file, {
      contentType: file.type,
    });
    if (uploadError) {
      return { success: false, error: "Couldn’t upload the file. Try again." };
    }

    const { data: document, error: insertError } = await admin
      .from("provider_documents")
      .insert({
        provider_id: context.provider.id,
        document_type: documentType,
        document_url: path,
        status: "draft",
      })
      .select("id")
      .single();
    if (insertError || !document) {
      await storage.remove([path]);
      return { success: false, error: "Couldn’t save the file. Try again." };
    }

    return { success: true, documentId: document.id };
  } catch {
    return { success: false, error: "Couldn’t upload the file. Try again." };
  }
}

export async function completeIdentityVerification(
  providerId: string,
  documentIds: string[],
  userId: string,
  bookingId?: string,
): Promise<VerificationResult> {
  const documents = z.array(uuid).length(2).safeParse(documentIds);
  if (!documents.success || new Set(documents.data).size !== 2) {
    return {
      success: false,
      error: "Upload both required documents before submitting.",
    };
  }
  if (bookingId !== undefined && !uuid.safeParse(bookingId).success) {
    return { success: false, error: "This booking couldn’t be found." };
  }

  try {
    const context = await getEligibleProvider(userId, providerId);
    if (!context) return { success: false, error: unavailable };

    const admin = createAdminClient();
    const { data: submitted, error } = await admin.rpc(
      "submit_provider_verification",
      {
        p_provider_id: context.provider.id,
        p_user_id: context.user.id,
        p_document_ids: documents.data,
        ...(bookingId ? { p_booking_id: bookingId } : {}),
      },
    );
    if (error) {
      return {
        success: false,
        error:
          "Couldn’t submit your documents. Check your phone verification and try again.",
      };
    }

    revalidatePath(verificationPath);
    if (bookingId) revalidatePath(`/dashboard/provider/jobs/${bookingId}`);
    if (submitted) {
      revalidatePath("/admin");
      revalidatePath("/admin/verifications");
      await notifyAdminNewVerificationSubmission({
        providerName: context.user.email?.split("@")[0] || "Provider",
        providerId: context.provider.id,
        providerType: context.providerType,
      }).catch((error: unknown) => {
        console.error("Admin verification notification failed:", error);
      });
    }

    return { success: true };
  } catch {
    return {
      success: false,
      error: "Couldn’t submit your documents. Try again.",
    };
  }
}

export async function discardVerificationDocument(
  providerId: string,
  documentId: string,
  userId: string,
): Promise<VerificationResult> {
  const failure = {
    success: false,
    error: "Couldn’t remove the draft. Try again.",
  };
  if (!uuid.safeParse(documentId).success) return failure;

  try {
    const context = await getEligibleProvider(userId, providerId);
    if (!context) return { success: false, error: unavailable };

    const admin = createAdminClient();
    const { data: draft, error } = await admin
      .from("provider_documents")
      .delete()
      .eq("id", documentId)
      .eq("provider_id", context.provider.id)
      .eq("status", "draft")
      .like("document_url", `${context.user.id}/%`)
      .select("id, document_type, document_url, created_at")
      .maybeSingle();
    if (error || !draft) return failure;

    // Claim the draft before touching storage so a concurrent submission
    // either owns the document already or can no longer reference it.
    const removal = await admin.storage
      .from(documentBucket)
      .remove([draft.document_url])
      .catch(() => null);
    if (!removal || removal.error) {
      const { error: restoreError } = await admin
        .from("provider_documents")
        .insert({
          ...draft,
          provider_id: context.provider.id,
          status: "draft",
        });
      if (restoreError)
        console.error("Could not restore an unremoved verification draft.");
      return failure;
    }

    return { success: true };
  } catch {
    return failure;
  }
}
