/** @jest-environment node */

import { revalidatePath } from "next/cache";
import { getCachedUser } from "@/lib/cache/queries";
import {
  notifyCustomerReviewPrompt,
  notifyProviderCompletionConfirmed,
} from "@/lib/notifications/triggers";
import { setAuditContext } from "@/lib/services/audit-context";
import { customerConfirmCompletion } from "@/lib/services/booking-lifecycle";
import { createAdminClient } from "@/lib/supabase/admin";

jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/cache/queries");
jest.mock("@/lib/notifications/triggers", () => ({
  notifyCustomerReviewPrompt: jest.fn(),
  notifyProviderCompletionConfirmed: jest.fn(),
}));
jest.mock("@/lib/services/audit-context");
jest.mock("@/lib/supabase/admin");

const bookingId = "10000000-0000-4000-8000-000000000021";
const customerId = "10000000-0000-4000-8000-000000000022";
const providerId = "10000000-0000-4000-8000-000000000023";
const providerUserId = "10000000-0000-4000-8000-000000000024";

function row(data: Record<string, unknown>) {
  return {
    select: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    single: jest.fn().mockResolvedValue({ data, error: null }),
  };
}

function fixture(updated: object | null, ownerId = customerId) {
  const user = { id: customerId } as NonNullable<
    Awaited<ReturnType<typeof getCachedUser>>["user"]
  >;
  jest.mocked(getCachedUser).mockResolvedValue({ user, error: null });
  jest
    .mocked(notifyProviderCompletionConfirmed)
    .mockResolvedValue({ success: true });
  jest.mocked(notifyCustomerReviewPrompt).mockResolvedValue({ success: true });
  const change = {
    eq: jest.fn().mockReturnThis(),
    select: jest.fn().mockReturnThis(),
    maybeSingle: jest.fn().mockResolvedValue({ data: updated, error: null }),
  };
  const update = jest.fn().mockReturnValue(change);
  const tables: Record<string, unknown> = {
    bookings: {
      ...row({
        id: bookingId,
        customer_id: ownerId,
        status: "completed",
        provider_id: providerId,
        service_id: "service-1",
      }),
      update,
    },
    profiles: row({ full_name: "Fixture customer" }),
    service_providers: row({
      user_id: providerUserId,
      business_name: "Fixture provider",
    }),
    services: row({ name: "Cleaning" }),
  };
  const from = jest.fn((table: string) => tables[table]);
  jest
    .mocked(createAdminClient)
    .mockReturnValue({ from } as unknown as ReturnType<
      typeof createAdminClient
    >);
  return { change, update, from };
}

beforeEach(() => jest.resetAllMocks());

it("confirms only the owned completed row and notifies after the update commits", async () => {
  const { change, update } = fixture({ id: bookingId });

  await expect(customerConfirmCompletion(bookingId)).resolves.toEqual({
    success: true,
  });

  expect(setAuditContext).toHaveBeenCalledWith(
    expect.any(Object),
    customerId,
    "customer",
  );
  expect(update).toHaveBeenCalledWith({ status: "customer_confirmed" });
  expect(change.eq.mock.calls).toEqual([
    ["id", bookingId],
    ["customer_id", customerId],
    ["status", "completed"],
  ]);
  expect(change.select).toHaveBeenCalledWith("id");
  expect(change.maybeSingle.mock.invocationCallOrder[0]).toBeLessThan(
    jest.mocked(notifyProviderCompletionConfirmed).mock.invocationCallOrder[0],
  );
  expect(notifyProviderCompletionConfirmed).toHaveBeenCalledWith({
    providerUserId,
    providerId,
    bookingId,
    customerName: "Fixture customer",
    serviceName: "Cleaning",
  });
  expect(notifyCustomerReviewPrompt).toHaveBeenCalledWith({
    customerUserId: customerId,
    bookingId,
    providerName: "Fixture provider",
    serviceName: "Cleaning",
  });
  expect(revalidatePath).toHaveBeenCalledWith(
    `/dashboard/bookings/${bookingId}`,
  );
});

it("asks the customer to refresh when a competing update wins without issuing duplicate notices", async () => {
  const { from } = fixture(null);

  await expect(customerConfirmCompletion(bookingId)).resolves.toEqual({
    success: false,
    error: "This booking changed. Refresh to see the latest status.",
  });

  expect(from).not.toHaveBeenCalledWith("service_providers");
  expect(notifyProviderCompletionConfirmed).not.toHaveBeenCalled();
  expect(notifyCustomerReviewPrompt).not.toHaveBeenCalled();
  expect(revalidatePath).not.toHaveBeenCalled();
});

it("does not attempt to confirm someone else's booking", async () => {
  const { update } = fixture({ id: bookingId }, "other-customer");

  await expect(customerConfirmCompletion(bookingId)).resolves.toEqual({
    success: false,
    error: "This booking does not belong to you.",
  });

  expect(update).not.toHaveBeenCalled();
  expect(setAuditContext).not.toHaveBeenCalled();
  expect(notifyProviderCompletionConfirmed).not.toHaveBeenCalled();
  expect(notifyCustomerReviewPrompt).not.toHaveBeenCalled();
});
