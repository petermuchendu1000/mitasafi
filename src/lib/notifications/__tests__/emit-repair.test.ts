import { sendNotificationEmail } from "@/lib/email";
import { siteUrl } from "@/lib/site/urls";
import { createAdminClient } from "@/lib/supabase/admin";
import { notifyRepairReported } from "../emit";

jest.mock("@/lib/email", () => ({ sendNotificationEmail: jest.fn() }));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));

const requestId = "e3fd48a6-82dc-45ce-a2b6-334cee5163ec";

function table(data: Record<string, unknown> | null) {
  return {
    select: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    maybeSingle: jest.fn().mockResolvedValue({ data, error: null }),
    insert: jest.fn().mockResolvedValue({ error: null }),
  };
}

function fixture({ enabled = true, delivered = false } = {}) {
  const tables = {
    maintenance_requests: table({
      id: requestId,
      landlord_id: "owner",
      tenant_id: "renter",
      unit_id: "unit",
      category: "plumbing",
      urgency: "high",
    }),
    landlord_settings: table({ notify_maintenance_submitted: enabled }),
    profiles: table({ email: "owner@example.test" }),
    units: table({ unit_number: "B14", building_id: "building" }),
    buildings: table({ name: "Acacia Court" }),
    notification_log: table(delivered ? { id: "sent-record" } : null),
  };
  const from = jest.fn((name: keyof typeof tables) => tables[name]);
  jest
    .mocked(createAdminClient)
    .mockReturnValue({ from } as unknown as ReturnType<
      typeof createAdminClient
    >);
  jest.mocked(sendNotificationEmail).mockResolvedValue({ success: true });
  return tables;
}

beforeEach(() => jest.resetAllMocks());

it("uses the saved repair for the recipient, property and authenticated link", async () => {
  const tables = fixture();
  await notifyRepairReported({ requestId });

  expect(tables.maintenance_requests.eq).toHaveBeenCalledWith("id", requestId);
  expect(tables.maintenance_requests.select).toHaveBeenCalledWith(
    "id, landlord_id, tenant_id, unit_id, category, urgency",
  );
  expect(tables.profiles.eq).toHaveBeenCalledWith("id", "owner");
  expect(tables.units.eq).toHaveBeenCalledWith("landlord_id", "owner");
  expect(tables.buildings.eq).toHaveBeenCalledWith("landlord_id", "owner");
  expect(sendNotificationEmail).toHaveBeenCalledWith(
    expect.objectContaining({
      to: "owner@example.test",
      subject: "New repair request",
      text: expect.stringContaining(
        siteUrl(`/dashboard/landlord/maintenance/${requestId}`),
      ),
    }),
  );
  expect(tables.notification_log.insert).toHaveBeenCalledWith(
    expect.objectContaining({
      landlord_id: "owner",
      subject_type: "maintenance_request",
      subject_id: requestId,
      status: "sent",
    }),
  );
});

it.each([
  { enabled: false, delivered: false },
  { enabled: true, delivered: true },
])("skips mail when disabled or already delivered (%j)", async (settings) => {
  const tables = fixture(settings);
  await notifyRepairReported({ requestId });
  expect(sendNotificationEmail).not.toHaveBeenCalled();
  expect(tables.notification_log.insert).not.toHaveBeenCalled();
});
