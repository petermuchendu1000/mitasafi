import { render, screen } from "@testing-library/react";
import { notFound } from "next/navigation";
import {
  getVerificationDetail,
  type VerificationDetail,
} from "@/lib/services/admin-verification";
import VerificationDetailPage from "../[id]/page";

jest.mock("next/navigation", () => ({
  notFound: jest.fn(() => {
    throw new Error("not found");
  }),
}));
jest.mock("@/lib/services/admin-verification", () => ({
  getVerificationDetail: jest.fn(),
}));
jest.mock("../[id]/DocumentViewer", () => ({
  DocumentViewer: ({ document }: { document: { documentType: string } }) => (
    <div>{document.documentType}</div>
  ),
}));
jest.mock("../[id]/VerificationActions", () => ({
  VerificationActions: ({ canApprove }: { canApprove: boolean }) => (
    <button type="button" disabled={!canApprove}>
      Approve verification
    </button>
  ),
}));

const getDetail = jest.mocked(getVerificationDetail);
const submittedAt = "2026-12-06T10:00:00.000Z";

const detail: VerificationDetail = {
  providerId: "provider-id",
  providerName: "Juja Home Care",
  providerEmail: "",
  providerPhone: null,
  businessType: "company",
  reviewStatus: "pending",
  submittedAt,
  reviewUpdatedAt: submittedAt,
  documents: [
    {
      id: "current",
      documentType: "business_registration",
      documentUrl: "https://project.example.test/document",
      status: "pending",
      rejectionReason: null,
      reviewedAt: null,
      reviewedBy: null,
      createdAt: submittedAt,
    },
    {
      id: "earlier",
      documentType: "national_id",
      documentUrl: "https://project.example.test/earlier",
      status: "rejected",
      rejectionReason: "Use the business certificate",
      reviewedAt: "2026-12-05T10:00:00.000Z",
      reviewedBy: "reviewer-id",
      createdAt: "2026-12-04T10:00:00.000Z",
    },
  ],
};

function load() {
  return VerificationDetailPage({
    params: Promise.resolve({ id: detail.providerId }),
    searchParams: Promise.resolve({ filter: "all", page: "2" }),
  });
}

it("keeps older files collapsed and preserves the queue position", async () => {
  getDetail.mockResolvedValue({ data: detail, error: null });
  render(await load());
  expect(
    screen.getByRole("heading", { name: detail.providerName }),
  ).toBeVisible();
  expect(screen.getByText("business_registration")).toBeVisible();
  expect(screen.getByText("national_id")).not.toBeVisible();
  expect(
    screen.getByRole("button", { name: "Approve verification" }),
  ).toBeEnabled();
  expect(
    screen.getByRole("link", { name: "Back to verifications" }),
  ).toHaveAttribute("href", "/admin/verifications?filter=all&page=2");
});

it("blocks approval when a submitted file is unavailable", async () => {
  getDetail.mockResolvedValue({
    data: {
      ...detail,
      documents: [{ ...detail.documents[0], documentUrl: null }],
    },
    error: null,
  });
  render(await load());
  expect(
    screen.getByRole("button", { name: "Approve verification" }),
  ).toBeDisabled();
});

it("shows a recoverable load error with the same case URL", async () => {
  getDetail.mockResolvedValue({ data: null, error: "load-failed" });
  render(await load());
  expect(
    screen.getByRole("heading", { name: "Couldn’t load verification" }),
  ).toBeVisible();
  expect(screen.getByRole("link", { name: "Try again" })).toHaveAttribute(
    "href",
    "/admin/verifications/provider-id?filter=all&page=2",
  );
  expect(
    screen.queryByRole("button", { name: "Approve verification" }),
  ).toBeNull();
});

it("uses the protected not-found path for missing cases", async () => {
  getDetail.mockResolvedValue({ data: null, error: "not-found" });
  await expect(load()).rejects.toThrow("not found");
  expect(notFound).toHaveBeenCalled();
});
