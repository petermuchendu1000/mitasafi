import { fireEvent, render, screen, within } from "@testing-library/react";
import { HelpSidebar } from "../settings/HelpSidebar";
import { HelpClient } from "./HelpClient";

const supportEmail = "support@example.com";

it("shows the repair steps and opens the relevant screens from search", () => {
  render(<HelpClient supportEmail={supportEmail} />);
  const search = screen.getByRole("searchbox", { name: "Search help" });
  fireEvent.change(search, { target: { value: "repairs" } });

  const name = "How does a tenant report a repair?";
  const topic = screen.getByRole("button", { name });
  const answer = within(screen.getByRole("region", { name }));
  const otherResult = screen.getByRole("button", {
    name: "Where do I find repair requests from my tenants?",
  });

  expect(otherResult).toHaveAttribute("aria-expanded", "false");

  expect(
    answer.getByText(/open Repairs and choose Report a repair/),
  ).toBeVisible();
  expect(answer.getByRole("link", { name: "Open My home" })).toHaveAttribute(
    "href",
    "/dashboard/rent",
  );
  expect(
    answer.getByRole("link", { name: "Open Maintenance" }),
  ).toHaveAttribute("href", "/dashboard/landlord/maintenance");

  fireEvent.click(topic);
  expect(topic).toHaveAttribute("aria-expanded", "false");
  expect(screen.queryByRole("region", { name })).toBeNull();
  fireEvent.click(topic);
  expect(topic).toHaveAttribute("aria-expanded", "true");
});

it("keeps contact options available for a search with no results", () => {
  render(<HelpClient supportEmail={supportEmail} />);
  fireEvent.change(screen.getByRole("searchbox", { name: "Search help" }), {
    target: { value: "no-such-topic" },
  });
  expect(screen.getByRole("status")).toHaveTextContent("No matching answers.");
  expect(screen.getByRole("link", { name: supportEmail })).toHaveAttribute(
    "href",
    `mailto:${supportEmail}`,
  );
  expect(
    screen.getByRole("link", { name: "Other ways to reach us" }),
  ).toHaveAttribute("href", "/contact");
});

it("offers contextual Settings help and a route to the full Help Center", () => {
  render(<HelpSidebar />);
  const help = within(
    screen.getByRole("complementary", { name: "Settings help" }),
  );
  fireEvent.click(help.getByText("How do I check online rent collection?"));
  expect(
    help.getByRole("link", { name: "Check collection status" }),
  ).toHaveAttribute("href", "/dashboard/landlord/reconcile#collection-status");
  fireEvent.click(help.getByText("Which requests can send me an email?"));
  expect(
    help.getByText(/when the corresponding alert is enabled/),
  ).toBeVisible();
  expect(help.getByRole("link", { name: "Help center" })).toHaveAttribute(
    "href",
    "/dashboard/landlord/help",
  );
});

it("omits the duplicate collection shortcut when the Bank tab shows it", () => {
  render(<HelpSidebar hideCollectionLink />);
  fireEvent.click(screen.getByText("How do I check online rent collection?"));
  expect(
    screen.getByText(/shows whether online collection is active/),
  ).toBeVisible();
  expect(
    screen.queryByRole("link", { name: "Check collection status" }),
  ).toBeNull();
});
