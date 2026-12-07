import { fireEvent, render, screen } from "@testing-library/react";
import { reviewDispute } from "./actions";
import { DisputeDecision } from "./DisputeDecision";

const refresh = jest.fn();
jest.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
jest.mock("./actions", () => ({ reviewDispute: jest.fn() }));

test("reloading a stale decision resets the form even if the case version is unchanged", async () => {
  jest.mocked(reviewDispute).mockResolvedValueOnce({
    status: "stale",
    message: "This case has changed.",
  });
  render(
    <DisputeDecision
      id="dispute-id"
      version="2026-12-07T08:00:00Z"
      status="open"
    />,
  );

  fireEvent.click(screen.getByRole("button", { name: "Start review" }));
  const reload = await screen.findByRole("button", { name: "Reload case" });
  expect(screen.getByText("This case has changed.")).toBeInTheDocument();
  fireEvent.click(reload);

  expect(refresh).toHaveBeenCalledTimes(1);
  expect(
    await screen.findByRole("button", { name: "Start review" }),
  ).toBeEnabled();
  expect(screen.queryByText("This case has changed.")).not.toBeInTheDocument();
});
