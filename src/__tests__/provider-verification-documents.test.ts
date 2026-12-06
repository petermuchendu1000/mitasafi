import { providerDocumentPath } from "@/lib/storage/provider-verification";

const project = "https://project.example.test";
const owner = "provider-123";
const path = `${owner}/national_id.png`;

it("keeps an owned storage path", () => {
  expect(providerDocumentPath(path, owner, project)).toBe(path);
});

it("converts legacy project URLs into paths for fresh signing", () => {
  const url = `${project}/storage/v1/object/public/provider-documents/${path}`;
  expect(providerDocumentPath(url, owner, project)).toBe(path);
});

it.each([
  "someone-else/national_id.png",
  "provider-123/../national_id.png",
  "provider-123/%2E%2E/national_id.png",
  "https://other-project.example.test/storage/v1/object/sign/provider-documents/provider-123/national_id.png",
  "https://project.example.test/storage/v1/object/public/provider-public/provider-123/national_id.png",
])(
  "does not sign paths outside the provider's verification folder (%s)",
  (value) => {
    expect(providerDocumentPath(value, owner, project)).toBeNull();
  },
);
