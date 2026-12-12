import { submitRepairRequest } from "./actions";

const leaseId = "343e22df-fa20-48c1-948d-7e94951d5b17";
const submissionId = "3d6a1688-c752-4ebe-8900-652b0ddf0286";
const actorId = "4e42e27f-fcd2-4d19-b9d2-2ed44cb2180b";
const requestId = "29bd2404-5e20-4934-a555-e1627609aeb9";
const getUser = jest.fn();
const rpc = jest.fn();
const refresh = jest.fn();
const notify = jest.fn();
const callbacks: Array<() => void | Promise<void>> = [];

jest.mock("next/server", () => ({
  after: (callback: () => void | Promise<void>) => callbacks.push(callback),
}));
jest.mock("next/cache", () => ({
  revalidatePath: (path: string) => refresh(path),
}));
jest.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser } }),
}));
jest.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ rpc }),
}));
jest.mock("@/lib/notifications/emit", () => ({
  notifyRepairReported: (input: unknown) => notify(input),
}));

const report = {
  leaseId,
  submissionId,
  category: "plumbing",
  title: "  Leaking tap  ",
  description: "  Water collects under the sink.  ",
  urgency: "normal",
  preferredTime: " Mornings ",
  accessInstructions: " ",
} as const;

beforeEach(() => {
  jest.resetAllMocks();
  callbacks.length = 0;
  getUser.mockResolvedValue({ data: { user: { id: actorId } }, error: null });
  rpc.mockResolvedValue({
    data: { status: "created", repair_id: requestId },
    error: null,
  });
});

it("binds the saved report to the session, selected lease and stable submission key", async () => {
  const input = {
    ...report,
    actorId: "untrusted",
    landlordId: "untrusted",
    unitId: "untrusted",
    status: "closed",
  };
  await expect(submitRepairRequest(input)).resolves.toEqual({
    success: true,
    requestId,
    replayed: false,
  });
  expect(rpc).toHaveBeenCalledWith("report_tenant_repair", {
    p_actor_id: actorId,
    p_lease_id: leaseId,
    p_submission_id: submissionId,
    p_category: "plumbing",
    p_title: "Leaking tap",
    p_description: "Water collects under the sink.",
    p_urgency: "normal",
    p_preferred_time: "Mornings",
    p_access_instructions: null,
  });
  expect(refresh).toHaveBeenCalledWith(
    `/dashboard/landlord/maintenance/${requestId}`,
  );
  expect(refresh).toHaveBeenCalledWith("/dashboard/rent");
  expect(refresh).toHaveBeenCalledWith("/dashboard/notifications");
  expect(notify).not.toHaveBeenCalled();
  expect(callbacks).toHaveLength(1);
  await callbacks[0]();
  expect(notify).toHaveBeenCalledWith({ requestId });
});

it("returns the same saved ID on replay without rescheduling the email", async () => {
  rpc.mockResolvedValueOnce({
    data: { status: "existing", repair_id: requestId },
    error: null,
  });
  await expect(submitRepairRequest(report)).resolves.toEqual({
    success: true,
    requestId,
    replayed: true,
  });
  expect(callbacks).toHaveLength(0);
  expect(notify).not.toHaveBeenCalled();
});

it.each(["not_eligible", "conflict", "invalid", "unavailable"])(
  "handles the %s outcome before side effects",
  async (status) => {
    rpc.mockResolvedValueOnce({
      data: { status, repair_id: requestId, detail: "private" },
      error: null,
    });
    await expect(submitRepairRequest(report)).resolves.toEqual(
      expect.objectContaining({ success: false }),
    );
    expect(callbacks).toHaveLength(0);
    expect(refresh).not.toHaveBeenCalled();
  },
);

it("rejects malformed reports and invalid sessions before reaching the service RPC", async () => {
  await expect(
    submitRepairRequest({ ...report, leaseId: "invalid" }),
  ).resolves.toMatchObject({ reason: "invalid" });
  await expect(
    submitRepairRequest({ ...report, description: "x".repeat(4001) }),
  ).resolves.toMatchObject({ reason: "invalid" });
  getUser.mockResolvedValueOnce({
    data: { user: null },
    error: { message: "private" },
  });
  await expect(submitRepairRequest(report)).resolves.toMatchObject({
    reason: "unavailable",
  });
  expect(rpc).not.toHaveBeenCalled();
});

it("returns a retry for a malformed success or a lost transport response", async () => {
  rpc.mockResolvedValueOnce({
    data: { status: "created", repair_id: "unexpected" },
    error: null,
  });
  rpc.mockRejectedValueOnce(new Error("request lost"));
  await expect(submitRepairRequest(report)).resolves.toMatchObject({
    reason: "retry",
  });
  await expect(submitRepairRequest(report)).resolves.toMatchObject({
    reason: "retry",
  });
  expect(callbacks).toHaveLength(0);
});
