"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Camera, Check, FileText, Upload, X } from "lucide-react";
import {
  completeIdentityVerification,
  discardVerificationDocument,
  uploadVerificationDocument,
} from "./actions";

interface IdentityVerificationFormProps {
  userId: string;
  providerId: string;
  providerType: "individual" | "company";
  bookingId?: string;
}

interface UploadedFile {
  name: string;
  documentId: string;
}

const imageTypes = "image/jpeg,image/png,image/webp";
const documentTypes = `${imageTypes},application/pdf`;
const maxDocumentSize = 5 * 1024 * 1024;

const documentRequirements = {
  individual: [
    {
      id: "national_id",
      label: "National ID",
      description: "Front side of your Kenyan national ID card",
      icon: FileText,
      accept: documentTypes,
    },
    {
      id: "selfie_with_id",
      label: "Selfie with ID",
      description: "A clear photo of you holding your ID",
      icon: Camera,
      accept: imageTypes,
    },
  ],
  company: [
    {
      id: "business_registration",
      label: "Business Registration",
      description: "Certificate of incorporation or business registration",
      icon: FileText,
      accept: documentTypes,
    },
    {
      id: "kra_certificate",
      label: "KRA PIN Certificate",
      description: "Your business KRA PIN certificate",
      icon: FileText,
      accept: documentTypes,
    },
  ],
};

type DocumentRequirement = (typeof documentRequirements)["individual"][number];

export function IdentityVerificationForm({
  userId,
  providerId,
  providerType,
  bookingId,
}: IdentityVerificationFormProps) {
  const router = useRouter();
  const requirements = documentRequirements[providerType];
  const fileInputs = useRef<Record<string, HTMLInputElement | null>>({});
  const [uploads, setUploads] = useState<Record<string, UploadedFile>>({});
  const [documentChange, setDocumentChange] = useState<{
    id: string;
    action: "upload" | "remove";
  } | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const busy = Boolean(documentChange) || isSubmitting;
  const allRequiredUploaded = requirements.every(({ id }) => uploads[id]);

  async function selectFile(doc: DocumentRequirement, file: File) {
    if (busy) return;
    if (!file.size || file.size > maxDocumentSize) {
      setError("Choose a file under 5 MB.");
      return;
    }
    if (!doc.accept.split(",").includes(file.type)) {
      setError(
        doc.accept === imageTypes
          ? "Choose a JPG, PNG or WebP image."
          : "Choose a JPG, PNG, WebP or PDF file.",
      );
      return;
    }

    setDocumentChange({ id: doc.id, action: "upload" });
    setError(null);
    try {
      const result = await uploadVerificationDocument(
        providerId,
        doc.id,
        file,
        userId,
      );
      const { documentId } = result;
      if (!result.success || !documentId) {
        setError(result.error || "Couldn’t upload the file. Try again.");
        return;
      }

      const previous = uploads[doc.id];
      if (previous) {
        const discard = await discardVerificationDocument(
          providerId,
          previous.documentId,
          userId,
        );
        if (!discard.success) {
          await discardVerificationDocument(providerId, documentId, userId);
          setError("Couldn’t replace the file. Try again.");
          return;
        }
      }
      setUploads((current) => ({
        ...current,
        [doc.id]: { name: file.name, documentId },
      }));
    } catch {
      setError("Couldn’t upload the file. Try again.");
    } finally {
      setDocumentChange(null);
    }
  }

  async function removeFile(docId: string) {
    const upload = uploads[docId];
    if (!upload || busy) return;
    setDocumentChange({ id: docId, action: "remove" });
    setError(null);
    try {
      const result = await discardVerificationDocument(
        providerId,
        upload.documentId,
        userId,
      );
      if (!result.success) {
        setError(result.error || "Couldn’t remove the file. Try again.");
        return;
      }

      setUploads((current) => {
        const updated = { ...current };
        delete updated[docId];
        return updated;
      });
    } catch {
      setError("Couldn’t remove the file. Try again.");
    } finally {
      setDocumentChange(null);
    }
  }

  async function submitDocuments() {
    if (busy || !allRequiredUploaded) return;
    setIsSubmitting(true);
    setError(null);
    try {
      const result = await completeIdentityVerification(
        providerId,
        requirements.map(({ id }) => uploads[id].documentId),
        userId,
        bookingId,
      );
      if (result.success) router.refresh();
      else
        setError(result.error || "Couldn’t submit the documents. Try again.");
    } catch {
      setError("Couldn’t submit the documents. Try again.");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="space-y-4">
      {requirements.map((doc) => {
        const upload = uploads[doc.id];
        const Icon = upload ? Check : doc.icon;
        const change =
          documentChange?.id === doc.id ? documentChange.action : null;

        return (
          <section
            key={doc.id}
            aria-labelledby={`${doc.id}-label`}
            className={`rounded-xl border p-4 ${upload ? "border-teal-200 bg-teal-50/30" : "border-gray-200 bg-white"}`}
          >
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-gray-100 text-gray-700">
                <Icon size={20} aria-hidden="true" />
              </div>
              <div className="min-w-0 flex-1">
                <h2
                  id={`${doc.id}-label`}
                  className="font-medium text-gray-900"
                >
                  {doc.label}
                </h2>
                <p className="mt-0.5 text-sm text-gray-600">
                  {doc.description}
                </p>
                {upload && (
                  <p className="mt-2 break-words text-sm font-medium text-teal-800">
                    {upload.name}
                  </p>
                )}
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <input
                    id={doc.id}
                    ref={(el) => {
                      fileInputs.current[doc.id] = el;
                    }}
                    type="file"
                    accept={doc.accept}
                    onChange={(event) => {
                      const file = event.currentTarget.files?.[0];
                      event.currentTarget.value = "";
                      if (file) void selectFile(doc, file);
                    }}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => fileInputs.current[doc.id]?.click()}
                    disabled={busy}
                    aria-label={`${upload ? "Replace file for" : "Choose file for"} ${doc.label}`}
                    className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-gray-100 px-3 text-sm font-medium text-gray-800 hover:bg-gray-200 disabled:opacity-50"
                  >
                    <Upload size={16} aria-hidden="true" />
                    {change === "upload"
                      ? "Uploading…"
                      : upload
                        ? "Replace file"
                        : "Choose file"}
                  </button>
                  {upload && (
                    <button
                      type="button"
                      onClick={() => void removeFile(doc.id)}
                      aria-label={`Remove ${doc.label}`}
                      className="inline-flex min-h-11 min-w-11 items-center justify-center gap-1 text-sm text-gray-600 hover:text-red-600 disabled:opacity-50"
                      disabled={busy}
                    >
                      <X size={16} aria-hidden="true" />
                      {change === "remove" && "Removing…"}
                    </button>
                  )}
                </div>
              </div>
            </div>
          </section>
        );
      })}

      {error && (
        <p
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700"
        >
          {error}
        </p>
      )}

      <button
        type="button"
        onClick={() => void submitDocuments()}
        disabled={!allRequiredUploaded || busy}
        className="action-primary min-h-12 w-full rounded-lg px-4 py-2.5 font-semibold disabled:cursor-not-allowed disabled:opacity-50"
      >
        {isSubmitting ? "Submitting…" : "Submit for Review"}
      </button>
      <p className="text-center text-sm text-gray-600">
        Only you and the review team can access your documents.
      </p>
    </div>
  );
}
