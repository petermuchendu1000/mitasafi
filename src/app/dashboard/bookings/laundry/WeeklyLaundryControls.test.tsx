import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useRouter } from "next/navigation";
import { changeWeeklyLaundryPause } from "./actions";
import { WeeklyLaundryControls } from "./WeeklyLaundryControls";

jest.mock("next/navigation", () => ({ useRouter: jest.fn() }));
jest.mock("./actions", () => ({ changeWeeklyLaundryPause: jest.fn() }));

const seriesId = "53cd31f2-0cb0-43cc-b382-fcd6f6ff9642";
const refresh = jest.fn();

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(useRouter).mockReturnValue({
    refresh, back: jest.fn(), forward: jest.fn(), push: jest.fn(), replace: jest.fn(), prefetch: jest.fn(),
  });
});

it("keeps the requested pause available after an uncertain response", async () => {
  jest.mocked(changeWeeklyLaundryPause).mockResolvedValueOnce("unavailable").mockResolvedValueOnce("paused");
  render(<WeeklyLaundryControls seriesId={seriesId} paused={false} />);
  fireEvent.click(screen.getByRole("button", { name: "Pause future requests" }));
  const error = await screen.findByRole("alert");
  expect(error).toHaveTextContent("Try again");
  await waitFor(() => expect(error).toHaveFocus());
  expect(refresh).not.toHaveBeenCalled();

  fireEvent.click(await screen.findByRole("button", { name: "Pause future requests" }));
  expect(await screen.findByRole("status")).toHaveTextContent("Future requests paused.");
  expect(jest.mocked(changeWeeklyLaundryPause).mock.calls).toEqual([[seriesId, true], [seriesId, true]]);
  expect(refresh).toHaveBeenCalledTimes(1);
});

it("resumes an owned series without issuing requests directly", async () => {
  jest.mocked(changeWeeklyLaundryPause).mockResolvedValue("resumed");
  render(<WeeklyLaundryControls seriesId={seriesId} paused />);
  fireEvent.click(screen.getByRole("button", { name: "Resume future requests" }));
  expect(await screen.findByRole("status")).toHaveTextContent("Future requests resumed.");
  expect(changeWeeklyLaundryPause).toHaveBeenCalledWith(seriesId, false);
  expect(refresh).toHaveBeenCalledTimes(1);
});
