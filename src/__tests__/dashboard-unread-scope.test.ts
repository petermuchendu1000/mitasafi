/** @jest-environment node */

/**
 * The customer's unread badge must count the customer's own messages.
 *
 * getCustomerUnreadMessageCount runs on the admin client, which bypasses RLS.
 * It used to ask only for "unread, and not sent by me", which on a platform
 * with more than one conversation is every stranger's unread message. Measured
 * against live data: 173 returned where 4 were the customer's.
 *
 * The fake client below is a small PostgREST stand-in. It applies the recorded
 * filters to a fixture set, and it reproduces one real behaviour that matters
 * here: filtering on an embedded resource that the select never asked for is an
 * error (PGRST108), not a filter that quietly does nothing. That is what stops
 * this test from passing against a query that drops the join.
 */

import { createAdminClient } from "@/lib/supabase/admin";
import { getCustomerUnreadMessageCount } from "@/lib/services/dashboard";

jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));

const ME = "11111111-1111-4111-8111-111111111111";
const SOMEONE_ELSE = "22222222-2222-4222-8222-222222222222";
const PROVIDER = "33333333-3333-4333-8333-333333333333";

type MessageRow = {
  id: string;
  sender_id: string;
  is_read: boolean;
  /** Denormalised here for the fake's benefit; the real join supplies it. */
  booking_customer_id: string;
};

const MESSAGES: MessageRow[] = [
  // Mine: two unread from the provider.
  { id: "m1", sender_id: PROVIDER, is_read: false, booking_customer_id: ME },
  { id: "m2", sender_id: PROVIDER, is_read: false, booking_customer_id: ME },
  // Mine, but already read.
  { id: "m3", sender_id: PROVIDER, is_read: true, booking_customer_id: ME },
  // Mine, but I sent it, so it is not waiting for me.
  { id: "m4", sender_id: ME, is_read: false, booking_customer_id: ME },
  // Not mine. Three unread messages in a stranger's conversation.
  {
    id: "m5",
    sender_id: PROVIDER,
    is_read: false,
    booking_customer_id: SOMEONE_ELSE,
  },
  {
    id: "m6",
    sender_id: PROVIDER,
    is_read: false,
    booking_customer_id: SOMEONE_ELSE,
  },
  {
    id: "m7",
    sender_id: PROVIDER,
    is_read: false,
    booking_customer_id: SOMEONE_ELSE,
  },
];

const FIELD_FOR_FILTER: Record<string, keyof MessageRow> = {
  id: "id",
  sender_id: "sender_id",
  is_read: "is_read",
  "bookings.customer_id": "booking_customer_id",
};

function fakeClient(failWith: { message: string } | null = null) {
  const builder = (table: string) => {
    if (table !== "booking_messages") {
      throw new Error(`unexpected table ${table}`);
    }
    let selected = "";
    const predicates: ((row: MessageRow) => boolean)[] = [];

    const resolveField = (column: string) => {
      // PostgREST rejects a filter on an embedded resource the select did not
      // ask for. Without this the test would pass on a query that filters on
      // bookings.customer_id while never joining bookings.
      if (column.includes(".")) {
        const embed = column.split(".")[0];
        if (!selected.includes(embed)) {
          throw new Error(
            `PGRST108: '${embed}' is not an embedded resource in this request`,
          );
        }
      }
      const field = FIELD_FOR_FILTER[column];
      if (!field) throw new Error(`unknown column ${column}`);
      return field;
    };

    const chain = {
      select(columns: string) {
        selected = columns;
        return chain;
      },
      eq(column: string, value: unknown) {
        const field = resolveField(column);
        predicates.push((row) => row[field] === value);
        return chain;
      },
      neq(column: string, value: unknown) {
        const field = resolveField(column);
        predicates.push((row) => row[field] !== value);
        return chain;
      },
      then(
        resolve: (result: {
          count: number | null;
          error: { message: string } | null;
        }) => unknown,
      ) {
        if (failWith) return resolve({ count: null, error: failWith });
        const count = MESSAGES.filter((row) =>
          predicates.every((predicate) => predicate(row)),
        ).length;
        return resolve({ count, error: null });
      },
    };
    return chain;
  };

  return { from: builder } as unknown as ReturnType<typeof createAdminClient>;
}

beforeEach(() => jest.clearAllMocks());

it("counts only the unread messages in the caller's own bookings", async () => {
  jest.mocked(createAdminClient).mockReturnValue(fakeClient());

  // m1 and m2. Not m3 (read), not m4 (sent by me), not m5-m7 (someone else's).
  await expect(getCustomerUnreadMessageCount(ME)).resolves.toBe(2);
});

it("does not leak another customer's conversations into the badge", async () => {
  jest.mocked(createAdminClient).mockReturnValue(fakeClient());

  const mine = await getCustomerUnreadMessageCount(ME);
  const theirs = await getCustomerUnreadMessageCount(SOMEONE_ELSE);

  expect(mine).toBe(2);
  expect(theirs).toBe(3);
  // The platform-wide figure the old query returned. Neither customer may see it.
  const everyUnreadFromSomeoneElse = MESSAGES.filter(
    (row) => !row.is_read && row.sender_id !== ME,
  ).length;
  expect(everyUnreadFromSomeoneElse).toBe(5);
  expect(mine).not.toBe(everyUnreadFromSomeoneElse);
});

it("returns zero when the query fails rather than throwing", async () => {
  jest
    .mocked(createAdminClient)
    .mockReturnValue(fakeClient({ message: "connection reset" }));
  const spy = jest.spyOn(console, "error").mockImplementation(() => {});

  await expect(getCustomerUnreadMessageCount(ME)).resolves.toBe(0);

  spy.mockRestore();
});
