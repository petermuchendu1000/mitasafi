/**
 * Who can still write in a booking thread.
 *
 * The gate used to exclude `disputed`, so filing a dispute closed the
 * conversation at the moment the customer and the provider most needed to
 * explain themselves, and `resolved` kept it shut afterwards. It was the only
 * gate: booking_messages has no trigger and no status CHECK, and its RLS
 * policies test participation only, so this function alone decided it.
 *
 * The exhaustive test below reads the BookingStatus union from its source, so
 * a status added to the enum has to be classified here on purpose. A default
 * is what let `disputed` sit on the wrong side unnoticed.
 */
import fs from "fs";
import path from "path";
import { canSendBookingMessage } from "@/lib/booking-chat";
import type { BookingStatus } from "@/types/bookings";

/** Every member of the BookingStatus union, read from the type itself. */
function allStatuses(): BookingStatus[] {
  const src = fs.readFileSync(
    path.join(process.cwd(), "src/types/bookings.ts"),
    "utf8",
  );
  const block = /export type BookingStatus =([\s\S]*?);/.exec(src);
  if (!block) throw new Error("BookingStatus union not found");
  return [...block[1].matchAll(/"([a-z_]+)"/g)].map(
    (m) => m[1] as BookingStatus,
  );
}

const STATUSES = allStatuses();

/** A booking that never started, or will not continue. */
const CLOSED: BookingStatus[] = [
  "draft",
  "cancelled_customer",
  "cancelled_provider",
  "provider_no_show",
  "customer_no_show",
  "needs_reassignment",
  "abandoned",
];

describe("the status list is the real one", () => {
  it("read all 25 states", () => {
    // The file says 25. If the enum grows, this fails and the new status has
    // to be placed below rather than silently inheriting a side.
    expect(STATUSES).toHaveLength(25);
    expect(STATUSES).toContain("disputed");
    expect(STATUSES).toContain("resolved");
    expect(new Set(STATUSES).size).toBe(STATUSES.length);
  });
});

describe("messaging stays open where the parties still need it", () => {
  it("stays open while a dispute is live", () => {
    // The whole point of the fix.
    expect(canSendBookingMessage("disputed")).toBe(true);
  });

  it("stays open after the dispute is settled", () => {
    expect(canSendBookingMessage("resolved")).toBe(true);
  });

  it("is open for every status that is not explicitly closed", () => {
    const open = STATUSES.filter((s) => !CLOSED.includes(s));
    const wrong = open.filter((s) => !canSendBookingMessage(s));
    expect(wrong).toEqual([]);
  });

  it("treats a settled job the same as a settled dispute", () => {
    // completed was already open. resolved is the same kind of ending, so a
    // rule that opened one and shut the other was inconsistent on its face.
    expect(canSendBookingMessage("completed")).toBe(
      canSendBookingMessage("resolved"),
    );
  });
});

describe("the gate can still say no", () => {
  // Without this the fix could have been "return true", which would let
  // anyone write into a cancelled or abandoned booking.
  it.each(CLOSED)("is closed for %s", (status) => {
    expect(canSendBookingMessage(status)).toBe(false);
  });

  it("closes a real share of the states, so it is not a pass-through", () => {
    const closed = STATUSES.filter((s) => !canSendBookingMessage(s));
    expect(closed.sort()).toEqual([...CLOSED].sort());
    expect(closed.length).toBeGreaterThanOrEqual(7);
  });
});
