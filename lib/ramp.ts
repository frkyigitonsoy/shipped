/**
 * The ramp (v2 §3.3, ADR 0016): how many focused blocks a weekday asks of you.
 *
 * Levels live in code, not in the database. A weekday "hits the floor" when
 * its completed blocks reach the level's floor. The weekly review *suggests*
 * a level up when the floor was hit on at least 4 of the last 5 weekdays; the
 * owner decides. Weekends never count, for or against.
 *
 * Pure functions only: no database, no clock.
 */
import { addDays, dayOfWeek, type LocalDate } from "./time";

export type RampLevel = 1 | 2 | 3 | 4;

export const RAMP_LEVELS: Record<RampLevel, { floor: number; target: number }> = {
  1: { floor: 2, target: 4 },
  2: { floor: 3, target: 6 },
  3: { floor: 4, target: 8 },
  4: { floor: 5, target: 9 },
};

export const MAX_RAMP_LEVEL: RampLevel = 4;
/** Level-up is suggested when the floor was hit on at least this many… */
export const LEVEL_UP_HITS = 4;
/** …of this many most recent weekdays. */
export const LEVEL_UP_WINDOW = 5;

/** The only block lengths the UI offers (the database allows 1–120 for testing). */
export const BLOCK_LENGTHS = [25, 50, 90] as const;
export const DEFAULT_BLOCK_MINUTES = 50;

export function asRampLevel(level: number): RampLevel {
  return (level >= 1 && level <= 4 ? Math.trunc(level) : 1) as RampLevel;
}

export function rampFor(level: number): { level: RampLevel; floor: number; target: number } {
  const l = asRampLevel(level);
  return { level: l, ...RAMP_LEVELS[l] };
}

export function hitsFloor(completedBlocks: number, level: number): boolean {
  return completedBlocks >= rampFor(level).floor;
}

/** Monday to Friday. */
export function isWeekday(date: LocalDate): boolean {
  const dow = dayOfWeek(date);
  return dow >= 1 && dow <= 5;
}

/** The `count` most recent weekdays on or before `asOf`, newest first. */
export function recentWeekdays(asOf: LocalDate, count = LEVEL_UP_WINDOW): LocalDate[] {
  const days: LocalDate[] = [];
  for (let d = asOf; days.length < count; d = addDays(d, -1)) {
    if (isWeekday(d)) days.push(d);
  }
  return days;
}

export type LevelUpCheck = {
  eligible: boolean;
  /** How many of the window's weekdays hit the floor. */
  hits: number;
  days: { date: LocalDate; completed: number; hit: boolean }[];
  floor: number;
  nextLevel: RampLevel | null;
};

/**
 * Should the review suggest a level up? `completedByDate` maps local dates to
 * completed blocks (missing dates count as 0).
 */
export function levelUpCheck(completedByDate: Record<LocalDate, number>, level: number, asOf: LocalDate): LevelUpCheck {
  const { level: l, floor } = rampFor(level);
  const days = recentWeekdays(asOf).map((date) => {
    const completed = completedByDate[date] ?? 0;
    return { date, completed, hit: completed >= floor };
  });
  const hits = days.filter((d) => d.hit).length;
  const nextLevel = l < MAX_RAMP_LEVEL ? ((l + 1) as RampLevel) : null;
  return { eligible: nextLevel !== null && hits >= LEVEL_UP_HITS, hits, days, floor, nextLevel };
}

/** "Level 1 · floor 2 · target 4 · today 1 block" */
export function rampLine(level: number, completedToday: number): string {
  const { level: l, floor, target } = rampFor(level);
  return `Level ${l} · floor ${floor} · target ${target} · today ${completedToday} ${completedToday === 1 ? "block" : "blocks"}`;
}
