/** @jest-environment node */
import { fileDispute } from "@/app/dashboard/bookings/[id]/dispute/actions";
import { disputeEvidenceReference } from "@/lib/storage/dispute-evidence";

const customer = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const booking = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const provider = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const service = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const photo = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const providerUser = "ffffffff-ffff-4fff-8fff-ffffffffffff";
const upload = jest.fn();
const remove = jest.fn();
const notify = jest.fn();
const revalidate = jest.fn();
const disputeLookup = jest.fn();
const submit = jest.fn();
const onResponse: (() => Promise<void>)[] = [];

jest.mock("@/lib/cache/queries", () => ({
  getCachedUser: () => Promise.resolve({ user: { id: customer } }),
}));
jest.mock("@/lib/notifications/triggers", () => ({
  notifyProviderDisputeFiled: (...args: unknown[]) => notify(...args),
}));
jest.mock("next/cache", () => ({
  revalidatePath: (...args: unknown[]) => revalidate(...args),
}));
jest.mock("next/server", () => ({
  after: (callback: () => Promise<void>) => onResponse.push(callback),
}));
jest.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const rows: Record<string, object> = {
        bookings: {
          status: "completed",
          provider_id: provider,
          service_id: service,
        },
        service_providers: { user_id: providerUser },
        services: { name: "House cleaning" },
        profiles: { full_name: "Customer" },
      };
      const select = {
        select: () => select,
        eq: () => select,
        in: () => select,
        order: () => select,
        limit: () => select,
        maybeSingle: () =>
          table === "booking_disputes"
            ? disputeLookup()
            : Promise.resolve({ data: rows[table], error: null }),
      };
      return select;
    },
    rpc: (name: string, args: unknown) => ({
      maybeSingle: () => submit(name, args),
    }),
    storage: {
      from: () => ({ upload, remove }),
    },
  }),
}));

function report() {
  const data = new FormData();
  data.set("bookingId", booking);
  data.set("disputeType", "quality");
  data.set("description", "The reported work outcome requires support.");
  data.set("desiredResolution", "redo_service");
  return data;
}

function png() {
  const contents = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==",
    "base64",
  );
  return new File([contents], "photo.png", { type: "image/png" });
}

beforeEach(() => {
  jest.resetAllMocks();
  onResponse.length = 0;
  upload.mockResolvedValue({ error: null });
  remove.mockResolvedValue({ error: null });
  disputeLookup.mockResolvedValue({ data: null, error: null });
});

it("does not upload a non-image with an allowed MIME label", async () => {
  const data = report();
  data.set(
    "evidence_0",
    new File(["plain text"], "photo.png", { type: "image/png" }),
  );
  expect(await fileDispute(data)).toEqual({
    success: false,
    error: "Choose JPEG, PNG, or WebP images up to 5 MB each.",
  });
  expect(upload).not.toHaveBeenCalled();
  expect(submit).not.toHaveBeenCalled();
});

it.each(["23514", "PGRST202"])(
  "removes files from a rejected filing (%s) and sends no notification",
  async (code) => {
    const log = jest.spyOn(console, "error").mockImplementation(() => {});
    submit.mockResolvedValue({ error: { code }, data: null });
    const data = report();
    data.set("evidence_0", png());

    expect(await fileDispute(data)).toEqual({
      success: false,
      error: "We couldn’t send your report. Please try again.",
    });
    const path = upload.mock.calls[0][0];
    expect(disputeEvidenceReference(path, customer, booking)).toEqual({
      bucket: "dispute-evidence",
      path,
    });
    expect(submit).toHaveBeenCalledWith(
      "file_booking_dispute",
      expect.objectContaining({
        p_booking_id: booking,
        p_customer_id: customer,
        p_evidence_paths: [path],
      }),
    );
    expect(remove).toHaveBeenCalledWith([path]);
    expect(notify).not.toHaveBeenCalled();
    log.mockRestore();
  },
);

it("cleans this attempt's uploads when a concurrent report already exists", async () => {
  const data = report();
  data.set("evidence_0", png());
  submit.mockResolvedValue({
    data: { outcome: "existing", dispute_id: "existing-report" },
    error: null,
  });

  expect(await fileDispute(data)).toEqual({
    success: true,
    disputeId: "existing-report",
  });
  expect(remove).toHaveBeenCalledWith([upload.mock.calls[0][0]]);
  expect(notify).not.toHaveBeenCalled();
  expect(revalidate).toHaveBeenCalledWith("/admin/disputes");
});

it("recovers a committed report after a transport error without removing its photos", async () => {
  const data = report();
  data.set("evidence_0", png());
  disputeLookup
    .mockResolvedValueOnce({ data: null })
    .mockImplementationOnce(() =>
      Promise.resolve({
        data: { id: submit.mock.calls[0][1].p_dispute_id },
      }),
    );
  submit.mockRejectedValue(new Error("connection reset"));

  expect(await fileDispute(data)).toEqual({
    success: true,
    disputeId: submit.mock.calls[0][1].p_dispute_id,
  });
  expect(remove).not.toHaveBeenCalled();
  await Promise.all(onResponse.map((callback) => callback()));
  expect(notify).toHaveBeenCalledTimes(1);
  expect(notify).toHaveBeenCalledWith(
    expect.objectContaining({
      providerId: provider,
      providerUserId: providerUser,
      bookingId: booking,
    }),
  );
});

it("cleans up files when a later upload fails before filing", async () => {
  const data = report();
  data.set("evidence_0", png());
  data.set("evidence_1", png());
  upload.mockResolvedValueOnce({ error: null });
  upload.mockRejectedValueOnce(new Error("storage unavailable"));

  expect(await fileDispute(data)).toEqual({
    success: false,
    error: "We couldn’t upload your photos. Please try again.",
  });
  expect(remove).toHaveBeenCalledWith(upload.mock.calls.map(([path]) => path));
  expect(submit).not.toHaveBeenCalled();
});

it("signs only canonical or historical keys for the same booking and reporter", () => {
  const path = customer + "/" + booking + "/" + photo + ".png";
  const historic =
    "dispute-evidence/" +
    customer +
    "/" +
    booking +
    "_1786123456789_a1b2c3.jpg";
  const legacyUrl =
    "https://example.test/storage/v1/object/public/dispute-evidence/" +
    historic;
  expect(disputeEvidenceReference(path, customer, booking)).toEqual({
    bucket: "dispute-evidence",
    path,
  });
  expect(disputeEvidenceReference(legacyUrl, customer, booking)).toEqual({
    bucket: "dispute-evidence",
    path: historic,
  });
  expect(
    disputeEvidenceReference(
      "https://example.test/storage/v1/object/public/provider-documents/" +
        historic,
      customer,
      booking,
    ),
  ).toEqual({ bucket: "provider-documents", path: historic });
  expect(
    disputeEvidenceReference(
      "https://example.test/storage/v1/object/public/provider-documents/" +
        path,
      customer,
      booking,
    ),
  ).toBeNull();
  expect(disputeEvidenceReference(path, provider, booking)).toBeNull();
  expect(disputeEvidenceReference(path, customer, provider)).toBeNull();
  expect(
    disputeEvidenceReference(
      legacyUrl.replace("_a1b2c3.jpg", "_%2e%2e.jpg"),
      customer,
      booking,
    ),
  ).toBeNull();
  expect(
    disputeEvidenceReference("https://example.test/" + path, customer, booking),
  ).toBeNull();
});
