import { fireEvent, render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import type { CatalogEntry, CatalogOptions } from "@/types/admin-catalog";
import AdminCatalogPage from "../page";

const list = jest.fn();
const getEntry = jest.fn();
const options = jest.fn();
const save = jest.fn();
const replace = jest.fn();

jest.mock("@/lib/services/admin-catalog", () => ({
  getAdminCatalog: (...args: unknown[]) => list(...args),
  getAdminCatalogEntry: (...args: unknown[]) => getEntry(...args),
  getAdminCatalogOptions: (...args: unknown[]) => options(...args),
  saveAdminCatalog: (...args: unknown[]) => save(...args),
}));

jest.mock("next/navigation", () => ({
  redirect: (href: string) => {
    throw new Error(href);
  },
  useRouter: () => ({ replace }),
}));

jest.mock("next/link", () => ({
  __esModule: true,
  default: ({
    href,
    children,
    "aria-current": current,
    "aria-describedby": description,
  }: ComponentProps<"a">) => (
    <a href={href} aria-current={current} aria-describedby={description}>
      {children}
    </a>
  ),
}));

const serviceId = "8070ed1d-14af-402d-8996-bfdab6514ea4";
const categoryId = "014ac080-d177-4e64-aa2d-936e7861b377";
const otherCategory = "4d4281a0-8887-41e2-9a8f-35af2d56a5a5";
const subcategoryId = "5528c89e-fe14-4b5d-a1a7-9a52fa35012a";
const typeId = "2e5e0c59-ccd1-404b-ac44-5cb31fb5e2e0";
const updatedAt = "2026-12-07T09:00:00Z";

const choices: CatalogOptions = {
  categories: [
    { id: categoryId, name: "Plumbing", isActive: true },
    { id: otherCategory, name: "Cleaning", isActive: false },
  ],
  subcategories: [
    { id: subcategoryId, name: "Drain work", isActive: true, categoryId },
  ],
  serviceTypes: [{ id: typeId, name: "Scheduled repair", flow: "scheduled" }],
};

const entry: CatalogEntry = {
  id: serviceId,
  updatedAt,
  capabilitiesLocked: true,
  kind: "service",
  values: {
    name: "Drain cleaning",
    slug: "drain-cleaning",
    description: "Clear drain blockages.",
    meta_title: null,
    meta_description: null,
    category_id: categoryId,
    subcategory_id: subcategoryId,
    service_type_id: typeId,
    is_active: true,
    short_description: null,
    requires_site_visit: true,
    keywords: [],
    requirements: {
      min_verification_level: "standard",
      background_check_required: false,
      certification_required: false,
      certification_description: null,
      min_experience_years: null,
      reference_count_required: null,
      insurance_required: false,
      review_sla_hours: null,
    },
  },
};

function renderPage(searchParams: Record<string, string | string[]> = {}) {
  return AdminCatalogPage({ searchParams: Promise.resolve(searchParams) });
}

function change(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label, { exact: true }), {
    target: { value },
  });
}

function toggle(label: string) {
  fireEvent.click(screen.getByLabelText(label, { exact: true }));
}

beforeEach(() => {
  jest.resetAllMocks();
  list.mockResolvedValue({
    items: [
      { ...entry.values, id: serviceId, updatedAt, parentName: "Plumbing" },
    ],
    total: 13,
    page: 1,
    totalPages: 2,
  });
  getEntry.mockResolvedValue({ entry });
  options.mockResolvedValue({ options: choices });
  save.mockResolvedValue({ success: true, id: serviceId });
});

it("lists the selected kind and carries filters through editor and page links", async () => {
  render(await renderPage({ q: "Drains & pipes", status: "published" }));
  expect(list).toHaveBeenCalledWith({
    kind: "service",
    query: "Drains & pipes",
    status: "published",
    page: 1,
  });
  expect(getEntry).not.toHaveBeenCalled();
  expect(options).not.toHaveBeenCalled();
  expect(
    screen.getByRole("heading", { name: "Service catalog" }),
  ).toBeVisible();
  expect(screen.getByRole("link", { name: "Services" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  expect(screen.getByRole("searchbox", { name: "Search catalog" })).toHaveValue(
    "Drains & pipes",
  );
  expect(screen.getByRole("link", { name: "Add service" })).toHaveAttribute(
    "href",
    "/admin/services?kind=service&q=Drains+%26+pipes&status=published&new=1",
  );
  expect(
    screen.getByRole("link", { name: "Edit service" }),
  ).toHaveAccessibleDescription("Drain cleaning");
  expect(screen.getByRole("link", { name: "Next" })).toHaveAttribute(
    "href",
    "/admin/services?q=Drains+%26+pipes&status=published&page=2",
  );
});

it("keeps an invalid edit link separate from creating a new entry", async () => {
  render(await renderPage({ kind: "subcategory", edit: "deleted", q: "pipe" }));

  expect(
    screen.getByRole("heading", { name: "Couldn’t find this subcategory" }),
  ).toBeVisible();
  expect(screen.getByRole("link", { name: "Back to catalog" })).toHaveAttribute(
    "href",
    "/admin/services?kind=subcategory&q=pipe",
  );
  expect(getEntry).not.toHaveBeenCalled();
  expect(options).not.toHaveBeenCalled();
});

it("adds a category unpublished by default with order, icon and metadata", async () => {
  render(
    await renderPage({
      kind: "category",
      new: "1",
      q: "pipe",
      status: "published",
    }),
  );
  expect(screen.getByRole("heading", { name: "Add category" })).toBeVisible();
  expect(screen.getByRole("checkbox", { name: "Published" })).not.toBeChecked();
  expect(options).not.toHaveBeenCalled();
  change("Name", "Pipework");
  change("Slug", "pipework");
  change("Icon name", "wrench");
  change("Display order", "4");
  fireEvent.click(screen.getByRole("checkbox", { name: "Primary category" }));
  fireEvent.click(screen.getByText("Search metadata", { exact: true }));
  change("Page title", "Pipework services");
  fireEvent.click(screen.getByRole("button", { name: "Save category" }));

  expect(await screen.findByRole("status")).toHaveTextContent(
    "Category saved.",
  );
  expect(save).toHaveBeenCalledWith(
    {
      kind: "category",
      values: {
        name: "Pipework",
        slug: "pipework",
        description: null,
        is_active: false,
        is_primary: true,
        icon: "wrench",
        display_order: 4,
        meta_title: "Pipework services",
        meta_description: null,
      },
    },
    undefined,
    undefined,
  );
  expect(replace).toHaveBeenCalledWith(
    "/admin/services?kind=category&q=pipe&status=published",
  );
});

it("sets the parent and ordering for a new subcategory", async () => {
  render(await renderPage({ kind: "subcategory", new: "1" }));
  change("Name", "Drain work");
  change("Slug", "drain-work");
  change("Category", categoryId);
  change("Display order", "12");
  fireEvent.click(screen.getByRole("button", { name: "Save subcategory" }));
  expect(await screen.findByRole("status")).toHaveTextContent(
    "Subcategory saved.",
  );
  expect(save).toHaveBeenCalledWith(
    {
      kind: "subcategory",
      values: {
        name: "Drain work",
        slug: "drain-work",
        description: null,
        is_active: false,
        display_order: 12,
        category_id: categoryId,
      },
    },
    undefined,
    undefined,
  );
});

it("clears a subcategory if the category changes", async () => {
  render(await renderPage({ new: "1" }));
  change("Category", categoryId);
  change("Subcategory", subcategoryId);
  change("Category", otherCategory);
  expect(screen.getByLabelText("Subcategory")).toHaveValue("");
  change("Category", categoryId);
  expect(screen.getByLabelText("Subcategory")).toHaveValue("");
});

it("saves typed service settings", async () => {
  render(await renderPage({ new: "1" }));
  change("Name", "Drain cleaning");
  change("Slug", "drain-cleaning");
  change("Category", categoryId);
  change("Service type", typeId);
  change("Keywords", " pipe, drain ");
  fireEvent.click(screen.getByText("Service capabilities", { exact: true }));
  toggle("Configure capabilities");
  toggle("Supports emergencies");
  expect(
    screen.getByLabelText("Emergency response time (minutes)"),
  ).toBeRequired();
  change("Emergency response time (minutes)", "120");
  toggle("Configure capabilities");
  expect(
    screen.getByLabelText("Emergency response time (minutes)"),
  ).toBeDisabled();
  toggle("Configure capabilities");
  expect(
    screen.getByLabelText("Emergency response time (minutes)"),
  ).toHaveValue(120);
  fireEvent.click(
    screen.getByText("Verification requirements", { exact: true }),
  );
  toggle("Configure verification requirements");
  change("Minimum verification level", "certified");
  toggle("Certification required");
  change("Certification details", "Plumbing trade certificate");
  fireEvent.click(screen.getByRole("button", { name: "Save service" }));
  expect(await screen.findByRole("status")).toHaveTextContent("Service saved.");
  expect(save).toHaveBeenCalledWith(
    expect.objectContaining({
      kind: "service",
      values: expect.objectContaining({
        category_id: categoryId,
        subcategory_id: null,
        service_type_id: typeId,
        keywords: ["pipe", "drain"],
        capabilities: expect.objectContaining({
          supports_emergency: true,
          emergency_response_sla_minutes: 120,
        }),
        requirements: expect.objectContaining({
          min_verification_level: "certified",
          certification_required: true,
          certification_description: "Plumbing trade certificate",
        }),
      }),
    }),
    undefined,
    undefined,
  );
}, 15_000);

it("preserves entered data after a conflict, omits locked capabilities, and reloads the same editor when stale", async () => {
  save.mockResolvedValueOnce({
    success: false,
    error: "Check the highlighted fields.",
    fieldErrors: { slug: "Slug already in use." },
  });
  save.mockResolvedValueOnce({
    success: false,
    error: "This entry has changed.",
    stale: true,
  });
  render(
    await renderPage({
      kind: "service",
      edit: serviceId,
      q: "pipes",
      page: "2",
    }),
  );
  expect(getEntry).toHaveBeenCalledWith("service", serviceId);
  expect(
    screen.getByText("Capabilities are locked after the first booking."),
  ).toBeVisible();
  const name = screen.getByRole("textbox", { name: "Name" });
  const slug = screen.getByRole("textbox", { name: "Slug" });
  change("Name", "Updated drain cleaning");
  fireEvent.click(
    screen.getByText("Verification requirements", { exact: true }),
  );
  fireEvent.click(
    screen.getByRole("checkbox", {
      name: "Configure verification requirements",
    }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Save service" }));
  expect(await screen.findByText("Slug already in use.")).toBeVisible();
  expect(slug).toHaveFocus();
  expect(name).toHaveValue("Updated drain cleaning");
  const [draft, id, version] = save.mock.calls[0];
  expect(draft.values).not.toHaveProperty("capabilities");
  expect(draft.values.requirements).toBeNull();
  expect(id).toBe(serviceId);
  expect(version).toBe(updatedAt);
  expect(replace).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole("button", { name: "Save service" }));
  const reload = await screen.findByRole("link", { name: "Reload editor" });
  expect(reload).toHaveFocus();
  expect(reload).toHaveAttribute(
    "href",
    "/admin/services?kind=service&q=pipes&page=2&edit=" + serviceId,
  );
  expect(name).toBeDisabled();
});
