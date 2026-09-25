/**
 * Time-zone arithmetic, in one place.
 *
 * The rule (ADR 0009): every *instant* is stored in UTC (`timestamptz`), and
 * every *wall-clock idea* ("09:00 every morning", "Sunday", "today") is
 * interpreted in the user's time zone at the last possible moment.
 *
 * Two kinds of values flow through this file:
 *   - `Date`      — an instant. Same moment everywhere on Earth.
 *   - `LocalDate` — a calendar date like "2026-09-26". No time, no zone.
 *   - `LocalTime` — a wall-clock time like "09:00". No date, no zone.
 *
 * Keeping them as different types is what stops the classic bug where a date
 * silently shifts by a day because it was parsed as midnight UTC.
 */
import { formatInTimeZone, fromZonedTime } from "date-fns-tz";

export const DEFAULT_TIMEZONE = "Europe/Istanbul";

/** A calendar date, "YYYY-MM-DD" (the format Postgres `date` uses). */
export type LocalDate = string;
/** A wall-clock time, "HH:MM" or "HH:MM:SS" (the format Postgres `time` uses). */
export type LocalTime = string;

const LOCAL_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const LOCAL_TIME_RE = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;

export function isLocalDate(value: string): value is LocalDate {
  if (!LOCAL_DATE_RE.test(value)) return false;
  // Reject impossible dates such as 2026-02-31 by round-tripping through UTC.
  return new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
}

export function isLocalTime(value: string): value is LocalTime {
  return LOCAL_TIME_RE.test(value);
}

/** True if the runtime knows this IANA zone name, e.g. "Europe/Istanbul". */
export function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone });
    return true;
  } catch {
    return false;
  }
}

/** The calendar date on the user's wall at `instant`. */
export function localDate(instant: Date, timeZone: string): LocalDate {
  return formatInTimeZone(instant, timeZone, "yyyy-MM-dd");
}

/** The wall-clock time ("HH:MM") on the user's wall at `instant`. */
export function localTime(instant: Date, timeZone: string): LocalTime {
  return formatInTimeZone(instant, timeZone, "HH:mm");
}

/**
 * Day of the week on the user's wall at `instant`: 0 = Sunday … 6 = Saturday.
 * Same numbering as `settings.review_dow` and JavaScript's getDay().
 */
export function localDayOfWeek(instant: Date, timeZone: string): number {
  // "i" is the ISO weekday: 1 = Monday … 7 = Sunday. 7 % 7 turns Sunday into 0.
  return Number(formatInTimeZone(instant, timeZone, "i")) % 7;
}

/**
 * The UTC instant at which the user's wall clock shows `time` on `date`.
 * Example: ("2026-09-26", "09:00", "Europe/Istanbul") -> 2026-09-26T06:00:00Z.
 *
 * This is the one function that turns "local" into "stored". Everything that
 * schedules something (notifications, plans) goes through it.
 */
export function zonedToUtc(date: LocalDate, time: LocalTime, timeZone: string): Date {
  if (!isLocalDate(date)) throw new Error(`Not a calendar date: "${date}"`);
  if (!isLocalTime(time)) throw new Error(`Not a wall-clock time: "${time}"`);
  const hhmmss = time.length === 5 ? `${time}:00` : time;
  // Pass a plain local string (no "Z", no offset): date-fns-tz then reads it as
  // wall-clock time in `timeZone`. With a "Z" the result would depend on the server's zone.
  const instant = fromZonedTime(`${date}T${hhmmss}`, timeZone);
  // An unknown zone gives "Invalid Date" rather than an error, so check.
  if (Number.isNaN(instant.getTime())) throw new Error(`Unknown time zone: "${timeZone}"`);
  return instant;
}

/**
 * Calendar arithmetic on dates without time zones: "2026-09-30" + 1 = "2026-10-01".
 * Done in UTC on purpose, because a LocalDate has no zone, so no DST can interfere.
 */
export function addDays(date: LocalDate, days: number): LocalDate {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Day of the week of a calendar date: 0 = Sunday … 6 = Saturday. */
export function dayOfWeek(date: LocalDate): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

/** The Monday on or before `date`. Weeks run Monday–Sunday (reviews.week_start). */
export function mondayOf(date: LocalDate): LocalDate {
  const dow = dayOfWeek(date); // 0 = Sunday
  const daysSinceMonday = (dow + 6) % 7; // Monday -> 0, Sunday -> 6
  return addDays(date, -daysSinceMonday);
}

/**
 * The UTC instants where the user's calendar day `date` starts and ends
 * (end is exclusive). For "what's on today?" queries against timestamptz columns.
 */
export function dayBounds(date: LocalDate, timeZone: string): { start: string; end: string } {
  return {
    start: zonedToUtc(date, "00:00", timeZone).toISOString(),
    end: zonedToUtc(addDays(date, 1), "00:00", timeZone).toISOString(),
  };
}

/**
 * The week a weekly review (and the partner email) done on `date` is about:
 * the Monday–Sunday week with most of its days already behind you.
 *   Thursday–Sunday -> this week (so a Sunday review covers Mon–Sun just ending);
 *   Monday–Wednesday -> last week (a Monday review looks back, not at a new week).
 */
export function reviewWeekOf(date: LocalDate): LocalDate {
  return mondayOf(addDays(date, -3));
}

/** Whole days from `from` to `to` (positive if `to` is later). */
export function daysBetween(from: LocalDate, to: LocalDate): number {
  const ms = Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`);
  return Math.round(ms / 86_400_000);
}

/** Format an instant for display in the user's zone, e.g. "Sat 26 Sep, 09:00". */
export function formatInstant(instant: Date | string, timeZone: string, pattern = "EEE d MMM, HH:mm"): string {
  return formatInTimeZone(typeof instant === "string" ? new Date(instant) : instant, timeZone, pattern);
}

/** Format a calendar date for display, e.g. "Sat 26 Sep". No zone needed: a date is a date. */
export function formatLocalDate(date: LocalDate, pattern = "EEE d MMM"): string {
  return formatInTimeZone(new Date(`${date}T12:00:00Z`), "UTC", pattern);
}
