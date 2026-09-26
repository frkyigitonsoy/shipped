// v2 §3.3 and §4.5: the ramp. Floors per level, "hit the floor", and when the
// weekly review may suggest a level up (the owner decides).
import { describe, expect, it } from "vitest";
import { hitsFloor, isWeekday, levelUpCheck, rampFor, rampLine, recentWeekdays } from "../lib/ramp";

describe("ramp levels", () => {
  it("has the four levels from the spec", () => {
    expect([1, 2, 3, 4].map((l) => rampFor(l))).toEqual([
      { level: 1, floor: 2, target: 4 },
      { level: 2, floor: 3, target: 6 },
      { level: 3, floor: 4, target: 8 },
      { level: 4, floor: 5, target: 9 },
    ]);
  });

  it("a day hits the floor when completed blocks reach it", () => {
    expect(hitsFloor(1, 1)).toBe(false);
    expect(hitsFloor(2, 1)).toBe(true);
    expect(hitsFloor(3, 2)).toBe(true);
    expect(hitsFloor(4, 4)).toBe(false);
  });

  it("the Today line counts up, never down", () => {
    expect(rampLine(1, 1)).toBe("Level 1 · floor 2 · target 4 · today 1 block");
    expect(rampLine(2, 0)).toBe("Level 2 · floor 3 · target 6 · today 0 blocks");
  });
});

describe("level-up eligibility (floor hit on ≥ 4 of the last 5 weekdays)", () => {
  // Sun 2026-09-27: the last five weekdays are Mon 21 – Fri 25.
  const SUNDAY = "2026-09-27";

  it("weekends never count", () => {
    expect(isWeekday("2026-09-26")).toBe(false); // Saturday
    expect(isWeekday("2026-09-27")).toBe(false); // Sunday
    expect(recentWeekdays(SUNDAY)).toEqual(["2026-09-25", "2026-09-24", "2026-09-23", "2026-09-22", "2026-09-21"]);
  });

  it("4 of 5 weekdays at the floor suggests the next level", () => {
    const counts = { "2026-09-21": 2, "2026-09-22": 3, "2026-09-23": 1, "2026-09-24": 2, "2026-09-25": 2 };
    const check = levelUpCheck(counts, 1, SUNDAY);
    expect(check.hits).toBe(4);
    expect(check.eligible).toBe(true);
    expect(check.nextLevel).toBe(2);
  });

  it("3 of 5 doesn't", () => {
    const counts = { "2026-09-21": 2, "2026-09-22": 2, "2026-09-23": 2 };
    expect(levelUpCheck(counts, 1, SUNDAY).eligible).toBe(false);
  });

  it("weekend blocks don't help", () => {
    const counts = { "2026-09-19": 9, "2026-09-20": 9, "2026-09-21": 2, "2026-09-22": 2, "2026-09-23": 2 };
    expect(levelUpCheck(counts, 1, SUNDAY).hits).toBe(3);
  });

  it("level 4 is the top: never suggests more", () => {
    const counts = Object.fromEntries(recentWeekdays(SUNDAY).map((d) => [d, 9]));
    const check = levelUpCheck(counts, 4, SUNDAY);
    expect(check.hits).toBe(5);
    expect(check.eligible).toBe(false);
    expect(check.nextLevel).toBeNull();
  });
});
