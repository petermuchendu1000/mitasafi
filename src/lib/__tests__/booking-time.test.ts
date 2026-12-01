import {
  formatVisitDateTime,
  getVisitFields,
  parseVisitTime,
} from "../booking-time";

describe("East Africa visit times", () => {
  it("keeps the selected wall-clock time when saving and displaying a visit", () => {
    const visit = parseVisitTime("2027-01-23", "14:15");

    expect(visit?.toISOString()).toBe("2027-01-23T11:15:00.000Z");
    expect(formatVisitDateTime(visit?.toISOString())).toBe(
      "Sat, 23 Jan 2027, 2:15 pm EAT",
    );
  });

  it("uses the Kenyan date when UTC is still on the previous day", () => {
    expect(getVisitFields(new Date("2027-01-23T21:10:00Z"))).toEqual({
      date: "2027-01-24",
      time: "00:10",
    });
  });

  it("rejects invalid calendar dates and times", () => {
    expect(parseVisitTime("2027-02-29", "10:30")).toBeNull();
    expect(parseVisitTime("2027-02-28", "24:60")).toBeNull();
  });
});
