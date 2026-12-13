import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ScheduleJobForm } from "./ScheduleJobForm";
import { scheduleJob } from "@/lib/services/booking-lifecycle";

const mockReplace = jest.fn();
const mockSuccess = jest.fn();

jest.mock("next/navigation", () => ({ useRouter: () => ({ replace: mockReplace }) }));
jest.mock("@/components/ui", () => ({ useToast: () => ({ success: mockSuccess }) }));
jest.mock("@/lib/services/booking-lifecycle", () => ({ scheduleJob: jest.fn() }));

const bookingId = "30e4c2cf-4e2d-4ec8-a49b-51a4ace647ee";
const updatedAt = "2026-12-13T12:45:42.118337+00:00";

beforeEach(() => jest.resetAllMocks());

function enterVisitTime() {
  fireEvent.change(screen.getByLabelText("Date"), { target: { value: "2099-12-14" } });
  fireEvent.change(screen.getByLabelText("Start time"), { target: { value: "09:30" } });
  fireEvent.change(screen.getByLabelText("End time (optional)"), { target: { value: "10:15" } });
  fireEvent.click(screen.getByRole("button", { name: "Confirm visit time" }));
}

it("submits the booking snapshot and selected Nairobi visit interval before showing success", async () => {
  jest.mocked(scheduleJob).mockResolvedValue({ success: true });
  render(<ScheduleJobForm bookingId={bookingId} expectedUpdatedAt={updatedAt} today="2099-12-13" />);

  enterVisitTime();

  await waitFor(() => expect(mockReplace).toHaveBeenCalledWith(`/dashboard/provider/jobs/${bookingId}`));
  expect(scheduleJob).toHaveBeenCalledWith({
    bookingId,
    expectedUpdatedAt: updatedAt,
    scheduledStart: "2099-12-14T06:30:00.000Z",
    scheduledEnd: "2099-12-14T07:15:00.000Z",
  });
  expect(mockSuccess).toHaveBeenCalledWith("Visit scheduled");
});

it("keeps the form available when the booking changed before submission", async () => {
  const message = "The booking changed while this page was open. Refresh the page before scheduling.";
  jest.mocked(scheduleJob).mockResolvedValue({ success: false, error: message });
  render(<ScheduleJobForm bookingId={bookingId} expectedUpdatedAt={null} today="2099-12-13" />);

  enterVisitTime();

  expect(await screen.findByRole("alert")).toHaveTextContent(message);
  expect(scheduleJob).toHaveBeenCalledWith(expect.objectContaining({ expectedUpdatedAt: null }));
  expect(mockReplace).not.toHaveBeenCalled();
  expect(mockSuccess).not.toHaveBeenCalled();
});

it("rejects a past visit at submit time before reaching the action", async () => {
  render(<ScheduleJobForm bookingId={bookingId} expectedUpdatedAt={updatedAt} today="1999-12-31" />);
  fireEvent.change(screen.getByLabelText("Date"), { target: { value: "2000-01-01" } });
  fireEvent.change(screen.getByLabelText("Start time"), { target: { value: "09:30" } });
  fireEvent.click(screen.getByRole("button", { name: "Confirm visit time" }));

  expect(await screen.findByRole("alert")).toHaveTextContent("Choose a future date and start time.");
  expect(scheduleJob).not.toHaveBeenCalled();
});

it("focuses the committed alert on repeated identical contention feedback", async () => {
  const message = "That time slot is no longer available. Choose another time.";
  jest.mocked(scheduleJob).mockResolvedValue({ success: false, error: message });
  render(<ScheduleJobForm bookingId={bookingId} expectedUpdatedAt={updatedAt} today="2099-12-13" />);
  enterVisitTime();

  await waitFor(() => expect(screen.getByRole("alert")).toHaveFocus());
  const submit = await screen.findByRole("button", { name: "Confirm visit time" });
  submit.focus();
  fireEvent.click(submit);

  await waitFor(() => expect(scheduleJob).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(screen.getByRole("alert")).toHaveFocus());
  expect(screen.getByRole("alert")).toHaveTextContent(message);
  expect(screen.getByLabelText("Start time")).toHaveValue("09:30");
});
