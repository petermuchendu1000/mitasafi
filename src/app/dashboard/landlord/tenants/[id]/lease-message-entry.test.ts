import { tenantLeaseMessageHref } from "./lease-message-entry";

const lease = {
  id: "cedfd15b-1a9f-4b98-bfa8-d332b1814d7b",
  status: "active",
  start_date: "2026-12-14",
  end_date: "2026-12-14",
  terminated_at: null,
};
const today = { year: 2026, month: 12, day: 14 };

test("links the exact verified household lease on both inclusive Nairobi date endpoints", () => {
  expect(tenantLeaseMessageHref(lease, true, "active", today)).toBe(
    `/dashboard/landlord/leases/${lease.id}/messages`,
  );
  expect(
    tenantLeaseMessageHref({ ...lease, end_date: null }, true, null, today),
  ).toContain(lease.id);
});

test("omits conversation for unlinked, blacklisted, future, expired or terminated leases", () => {
  expect(tenantLeaseMessageHref(lease, false, "active", today)).toBeNull();
  expect(tenantLeaseMessageHref(lease, true, "blacklisted", today)).toBeNull();
  expect(
    tenantLeaseMessageHref(
      { ...lease, status: "pending" },
      true,
      "active",
      today,
    ),
  ).toBeNull();
  expect(
    tenantLeaseMessageHref(
      { ...lease, start_date: "2026-12-15" },
      true,
      "active",
      today,
    ),
  ).toBeNull();
  expect(
    tenantLeaseMessageHref(
      { ...lease, end_date: "2026-12-13" },
      true,
      "active",
      today,
    ),
  ).toBeNull();
  expect(
    tenantLeaseMessageHref(
      { ...lease, terminated_at: "2026-12-14T07:45:00Z" },
      true,
      "active",
      today,
    ),
  ).toBeNull();
});
