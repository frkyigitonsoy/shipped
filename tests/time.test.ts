// Spec §11.3: recurring notification times are correct in Europe/Istanbul for a
// given UTC instant, including around midnight.
//
// Istanbul is UTC+3 all year (Turkey dropped daylight saving time in 2016),
// so 09:00 local is always 06:00 UTC. The London tests check that the same code
// also survives a daylight-saving change, because the app is multi-user-ready.
import { describe, expect, it } from "vitest";
import {
  addDays,
  dayBounds,
  dayOfWeek,
  daysBetween,
  isLocalDate,
  isValidTimeZone,
  localDate,
  localDayOfWeek,
  localTime,
  mondayOf,
  reviewWeekOf,
  zonedToUtc,
} from "../lib/time";

const IST = "Europe/Istanbul";

describe("zonedToUtc: local wall-clock -> stored UTC instant", () => {
  it("09:00 in Istanbul is 06:00 UTC", () => {
    expect(zonedToUtc("2026-09-26", "09:00", IST).toISOString()).toBe("2026-09-26T06:00:00.000Z");
  });

  it("accepts Postgres-style HH:MM:SS times", () => {
    expect(zonedToUtc("2026-09-26", "21:00:00", IST).toISOString()).toBe("2026-09-26T18:00:00.000Z");
  });

  it("00:30 local belongs to the previous UTC day", () => {
    expect(zonedToUtc("2026-09-26", "00:30", IST).toISOString()).toBe("2026-09-25T21:30:00.000Z");
  });

  it("follows daylight saving time where it exists (London, BST vs GMT)", () => {
    expect(zonedToUtc("2026-07-01", "09:00", "Europe/London").toISOString()).toBe("2026-07-01T08:00:00.000Z");
    expect(zonedToUtc("2026-12-01", "09:00", "Europe/London").toISOString()).toBe("2026-12-01T09:00:00.000Z");
  });

  it("rejects malformed input instead of guessing", () => {
    expect(() => zonedToUtc("26/09/2026", "09:00", IST)).toThrow();
    expect(() => zonedToUtc("2026-09-26", "9am", IST)).toThrow();
  });
});

describe("localDate / localDayOfWeek around midnight", () => {
  // 20:59:59 UTC on Friday 25 Sep = 23:59:59 Friday in Istanbul.
  const beforeMidnight = new Date("2026-09-25T20:59:59Z");
  // 21:00:00 UTC on Friday 25 Sep = 00:00:00 Saturday in Istanbul.
  const atMidnight = new Date("2026-09-25T21:00:00Z");

  it("the local date flips at local midnight, not UTC midnight", () => {
    expect(localDate(beforeMidnight, IST)).toBe("2026-09-25");
    expect(localDate(atMidnight, IST)).toBe("2026-09-26");
    // In UTC it is still the 25th for three more hours:
    expect(atMidnight.toISOString().slice(0, 10)).toBe("2026-09-25");
  });

  it("the local weekday flips with it (5 = Friday, 6 = Saturday)", () => {
    expect(localDayOfWeek(beforeMidnight, IST)).toBe(5);
    expect(localDayOfWeek(atMidnight, IST)).toBe(6);
  });

  it("Sunday is 0, matching settings.review_dow", () => {
    expect(localDayOfWeek(new Date("2026-09-27T09:00:00Z"), IST)).toBe(0);
  });

  it("localTime shows the wall clock", () => {
    expect(localTime(atMidnight, IST)).toBe("00:00");
  });

  it("the morning prompt for 'today' right after midnight fires later that same local day", () => {
    const today = localDate(atMidnight, IST); // "2026-09-26"
    const morning = zonedToUtc(today, "09:00", IST);
    expect(morning.toISOString()).toBe("2026-09-26T06:00:00.000Z");
    expect(morning.getTime()).toBeGreaterThan(atMidnight.getTime());
  });
});

describe("dayBounds: a local calendar day as a UTC range", () => {
  it("Istanbul's 26 Sep runs from 25 Sep 21:00 UTC to 26 Sep 21:00 UTC", () => {
    expect(dayBounds("2026-09-26", IST)).toEqual({
      start: "2026-09-25T21:00:00.000Z",
      end: "2026-09-26T21:00:00.000Z",
    });
  });

  it("a DST-change day in London is 25 hours long", () => {
    const { start, end } = dayBounds("2026-10-25", "Europe/London");
    expect((Date.parse(end) - Date.parse(start)) / 3_600_000).toBe(25);
  });
});

describe("calendar arithmetic on dates without zones", () => {
  it("addDays crosses month and year ends", () => {
    expect(addDays("2026-09-30", 1)).toBe("2026-10-01");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-09-26", 42)).toBe("2026-11-07");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });

  it("addDays is not fooled by a DST change", () => {
    // Europe switches clocks on 25 Oct 2026; a calendar day is still a calendar day.
    expect(addDays("2026-10-24", 2)).toBe("2026-10-26");
  });

  it("mondayOf finds the start of the week (weeks run Monday-Sunday)", () => {
    expect(dayOfWeek("2026-09-21")).toBe(1); // Monday
    expect(mondayOf("2026-09-21")).toBe("2026-09-21");
    expect(mondayOf("2026-09-26")).toBe("2026-09-21"); // Saturday
    expect(mondayOf("2026-09-27")).toBe("2026-09-21"); // Sunday belongs to the week that started Monday
  });

  it("reviewWeekOf: a review looks at the week mostly behind you", () => {
    expect(reviewWeekOf("2026-09-27")).toBe("2026-09-21"); // Sunday -> the week ending today
    expect(reviewWeekOf("2026-09-24")).toBe("2026-09-21"); // Thursday -> this week
    expect(reviewWeekOf("2026-09-28")).toBe("2026-09-21"); // Monday -> last week, not the new one
    expect(reviewWeekOf("2026-09-30")).toBe("2026-09-21"); // Wednesday -> still last week
  });

  it("daysBetween counts calendar days", () => {
    expect(daysBetween("2026-09-26", "2026-11-07")).toBe(42);
    expect(daysBetween("2026-09-26", "2026-09-25")).toBe(-1);
  });
});

describe("validation helpers", () => {
  it("isLocalDate rejects impossible dates", () => {
    expect(isLocalDate("2026-02-28")).toBe(true);
    expect(isLocalDate("2026-02-31")).toBe(false);
    expect(isLocalDate("2026-9-1")).toBe(false);
  });

  it("isValidTimeZone knows IANA zone names", () => {
    expect(isValidTimeZone("Europe/Istanbul")).toBe(true);
    expect(isValidTimeZone("Mars/Olympus_Mons")).toBe(false);
  });
});
