import { fireEvent, render, screen, within } from "@testing-library/react";
import { DocumentViewer } from "../DocumentViewer";

const mockRefresh = jest.fn();
jest.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: mockRefresh }),
}));

const storage = "https://storage.example.test";
const signedPath = "/storage/v1/object/sign/provider-documents/owner/";
const image = `${storage}${signedPath}id.webp?token=test-image-token`;
const document = {
  id: "id-document",
  documentType: "national_id",
  documentUrl: image,
  status: "pending",
  rejectionReason: null,
  reviewedAt: null,
  createdAt: "2026-12-06T11:00:00.000Z",
};

const previousSupabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;

beforeEach(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = storage;
  mockRefresh.mockClear();
});

afterEach(() => {
  if (previousSupabaseUrl === undefined)
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  else process.env.NEXT_PUBLIC_SUPABASE_URL = previousSupabaseUrl;
});

it("opens the labeled image dialog and restores focus when it closes", () => {
  const { container } = render(<DocumentViewer document={document} />);
  const viewer = container.querySelector("dialog")!;
  viewer.showModal = jest.fn(() => viewer.setAttribute("open", ""));
  viewer.close = jest.fn(() => {
    viewer.removeAttribute("open");
    fireEvent(viewer, new Event("close"));
  });

  const preview = screen.getByRole("button", { name: "Enlarge National ID" });
  fireEvent.click(preview);
  const dialog = screen.getByRole("dialog", { name: "National ID preview" });
  const close = within(dialog).getByRole("button", { name: "Close preview" });
  expect(close).toHaveFocus();

  fireEvent.click(within(dialog).getByRole("img", { name: "National ID" }));
  expect(viewer.close).not.toHaveBeenCalled();

  fireEvent(viewer, new Event("cancel", { cancelable: true }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(preview).toHaveFocus();

  fireEvent.click(preview);
  fireEvent.click(close);
  expect(preview).toHaveFocus();

  fireEvent.click(preview);
  fireEvent.click(viewer);
  expect(preview).toHaveFocus();
});

it("opens a private PDF without printing the signed token", () => {
  const pdf = `${storage}${signedPath}id.pdf?token=private-pdf-token`;
  const { container } = render(
    <DocumentViewer document={{ ...document, documentUrl: pdf }} />,
  );
  const original = screen.getByRole("link", {
    name: /Open original National ID/,
  });
  expect(screen.getByText("PDF document")).toBeVisible();
  expect(original).toHaveAttribute("href", pdf);
  expect(original).toHaveAttribute("target", "_blank");
  expect(original).toHaveAttribute("rel", "noopener noreferrer");
  expect(container).not.toHaveTextContent("private-pdf-token");
  expect(
    screen.queryByRole("button", { name: /Enlarge/ }),
  ).not.toBeInTheDocument();
});

it.each([
  null,
  `https://other.example${signedPath}id.webp?token=external-token`,
  `${storage}/storage/v1/object/public/provider-documents/id.webp`,
  `${storage}${signedPath}id.webp`,
])(
  "offers a reload instead of opening an unavailable or untrusted document",
  (documentUrl) => {
    render(<DocumentViewer document={{ ...document, documentUrl }} />);
    expect(screen.getByText("Document unavailable")).toBeVisible();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Reload preview" }));
    expect(mockRefresh).toHaveBeenCalledTimes(1);
  },
);

it("recovers a failed image preview when a fresh signed URL arrives", () => {
  const { rerender } = render(<DocumentViewer document={document} />);
  const preview = screen.getByRole("button", { name: "Enlarge National ID" });
  fireEvent.error(preview.querySelector("img")!);
  expect(screen.getByRole("status")).toHaveTextContent("Preview unavailable");
  expect(
    screen.queryByRole("button", { name: "Enlarge National ID" }),
  ).not.toBeInTheDocument();

  rerender(
    <DocumentViewer
      document={{ ...document, documentUrl: `${image}-fresh` }}
    />,
  );
  expect(
    screen.getByRole("button", { name: "Enlarge National ID" }),
  ).toBeVisible();
});
