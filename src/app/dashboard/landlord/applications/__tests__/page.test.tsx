import { render, screen } from "@testing-library/react";
import { createClient } from "@/lib/supabase/server";
import ApplicationsPage from "../page";

jest.mock("@/lib/supabase/server", () => ({ createClient: jest.fn() }));
jest.mock("../actions", () => ({ recordApplicationDecision: jest.fn() }));

function mockRead(notesError: { code: string } | null = null) {
  const application = {
    id: "app", listing_id: "listing", applicant_id: "applicant", full_name: "Example Applicant",
    phone: "0712345678", status: "new", created_at: "2026-12-07T12:00:00Z",
    email: null, occupation: null, employer: null, monthly_income: null, household_size: null,
    move_in_date: null, lease_months: null, message: null, decided_at: null,
  };
  const queue = {
    select: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    order: jest.fn().mockReturnThis(),
    limit: jest.fn().mockResolvedValue({ data: [application], error: null }),
  };
  const notes = {
    select: jest.fn().mockReturnThis(),
    in: jest.fn().mockResolvedValue({
      data: notesError ? null : [{ application_id: "app", landlord_notes: "Owner note" }],
      error: notesError,
    }),
  };
  const listings = {
    select: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    in: jest.fn().mockResolvedValue({ data: [{ id: "listing", title: "Example rental", rent_amount: 14000 }], error: null }),
  };
  const sources = {
    rental_applications: queue,
    rental_application_owner_notes: notes,
    listings,
  };
  jest.mocked(createClient).mockResolvedValue({
    auth: { getUser: jest.fn().mockResolvedValue({ data: { user: { id: "landlord" } } }) },
    from: jest.fn((name: keyof typeof sources) => sources[name]),
  } as unknown as Awaited<ReturnType<typeof createClient>>);
  return { queue, notes };
}

it("loads private notes through the owner-scoped view", async () => {
  const { queue, notes } = mockRead();
  render(await ApplicationsPage());

  expect(queue.select.mock.calls[0][0]).not.toContain("landlord_notes");
  expect(queue.eq).toHaveBeenCalledWith("landlord_id", "landlord");
  expect(notes.select).toHaveBeenCalledWith("application_id, landlord_notes");
  expect(notes.in).toHaveBeenCalledWith("application_id", ["app"]);
  expect(screen.getByRole("textbox", { name: "Private note" })).toHaveValue("Owner note");
});

it("keeps decisions unavailable when private notes could not be loaded", async () => {
  const log = jest.spyOn(console, "error").mockImplementation(() => {});
  mockRead({ code: "PGRST205" });
  try {
    render(await ApplicationsPage());
    expect(screen.getByRole("alert")).toHaveTextContent("We couldn’t load your applications.");
    expect(screen.queryByRole("button", { name: "Approved" })).toBeNull();
  } finally {
    log.mockRestore();
  }
});
