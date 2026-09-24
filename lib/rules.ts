/**
 * The business rules of "Evidence Over Eureka", as pure functions.
 *
 * "Pure" means: no database, no network, no clock. Every input is a parameter
 * and the answer is the return value. That is why these rules can be read in
 * one place and tested in milliseconds (tests/rules.test.ts).
 *
 * The same rules are enforced in more than one layer on purpose (ADR 0006):
 *   1. the database refuses bad data (constraints and a partial unique index),
 *   2. server actions call these functions first, to return a friendly message,
 *   3. the UI uses them to show the right dialog before you even submit.
 */
import { addDays, isLocalDate, type LocalDate } from "./time";

export type Track = "cash" | "build" | "signal";
export type ItemStatus = "live" | "parked" | "retired" | "done";

/** In display order. `as const` keeps the exact strings, which zod's z.enum needs. */
export const TRACKS = ["cash", "build", "signal"] as const satisfies readonly Track[];

export const TRACK_LABELS: Record<Track, string> = {
  cash: "Cash",
  build: "Build",
  signal: "Signal",
};

export const TRACK_DESCRIPTIONS: Record<Track, string> = {
  cash: "Paid work from skills you already have",
  build: "One product bet, six weeks at a time",
  signal: "One public output per week",
};

/** A build bet runs six weeks, then must pass its continue/kill gate. */
export const BUILD_CYCLE_DAYS = 42;
/** Default distance to a parked item's review date. */
export const DEFAULT_PARK_DAYS = 30;
/** "If-then" plans must name a concrete action; fewer words is usually vague. */
export const MIN_PLAN_ACTION_WORDS = 4;
export const PLAN_ACTION_HINT =
  "Name the exact first action, e.g. 'open the draft and write the intro'.";

/** Every rule answers in the same shape: fine, or not fine with a human sentence. */
export type RuleResult = { ok: true } | { ok: false; message: string };

const OK: RuleResult = { ok: true };
const fail = (message: string): RuleResult => ({ ok: false, message });

/** The minimum an item must carry for the rules below to reason about it. */
export type ItemFacts = {
  id: string;
  track: Track;
  status: ItemStatus;
  title?: string;
  cycle_ends_on?: LocalDate | null;
};

function isBlank(value: string | null | undefined): boolean {
  return value == null || value.trim() === "";
}

export function countWords(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

// ---------------------------------------------------------------------------
// Rule 1: one live item per track
// ---------------------------------------------------------------------------

/** The live item in `track`, if there is one (ignoring `exceptId`). */
export function liveItemIn<T extends ItemFacts>(items: T[], track: Track, exceptId?: string): T | undefined {
  return items.find((i) => i.track === track && i.status === "live" && i.id !== exceptId);
}

/**
 * Can an item go live in `track`? Not if another item there is already live.
 * The UI turns this refusal into the "park, retire or finish the current one"
 * dialog; the database's partial unique index is the last line of defence.
 */
export function checkCanGoLive(items: ItemFacts[], track: Track, candidateId?: string): RuleResult {
  const current = liveItemIn(items, track, candidateId);
  if (current) {
    const name = current.title ? `"${current.title}"` : "another item";
    return fail(
      `${TRACK_LABELS[track]} already has a live item: ${name}. Park it, retire it or mark it done first.`,
    );
  }
  return OK;
}

// ---------------------------------------------------------------------------
// Rule 2: parking needs a reason and a review date; retiring needs a lesson
// ---------------------------------------------------------------------------

export function defaultReviewOn(today: LocalDate): LocalDate {
  return addDays(today, DEFAULT_PARK_DAYS);
}

export function checkPark(input: { reason: string | null | undefined; reviewOn: string | null | undefined }, today: LocalDate): RuleResult {
  if (isBlank(input.reason)) return fail("Say why you're parking it. One line is enough.");
  if (isBlank(input.reviewOn) || !isLocalDate(input.reviewOn!)) return fail("Pick a date to look at it again.");
  if (input.reviewOn! <= today) return fail("The review date should be after today.");
  return OK;
}

export function checkRetire(input: { lesson: string | null | undefined }): RuleResult {
  if (isBlank(input.lesson)) return fail("Write the lesson in one sentence before retiring it.");
  return OK;
}

// ---------------------------------------------------------------------------
// Rule 3: if-then plans need a trigger time and a concrete action
// ---------------------------------------------------------------------------

export function checkPlanAction(action: string | null | undefined): RuleResult {
  if (isBlank(action)) return fail(`What will you do? ${PLAN_ACTION_HINT}`);
  if (countWords(action!) < MIN_PLAN_ACTION_WORDS) return fail(`That's a bit vague. ${PLAN_ACTION_HINT}`);
  return OK;
}

// ---------------------------------------------------------------------------
// 6-week bets (build track)
// ---------------------------------------------------------------------------

/** The gate date for a build bet that goes live on `today`. */
export function cycleEndsOn(today: LocalDate): LocalDate {
  return addDays(today, BUILD_CYCLE_DAYS);
}

/** A new build item must have its continue/kill gates written on day one. */
export function checkBuildGates(gates: string | null | undefined): RuleResult {
  if (isBlank(gates)) {
    return fail("Write the gates first: 'Continue if… / Kill if…'. Decide now, while you're calm.");
  }
  return OK;
}

/**
 * A live build bet whose gate date has arrived. Until its gate review is done
 * (continue or kill), nothing else can take the build slot.
 */
export function isPastGate(item: ItemFacts, today: LocalDate): boolean {
  return (
    item.track === "build" &&
    item.status === "live" &&
    item.cycle_ends_on != null &&
    item.cycle_ends_on <= today
  );
}

/**
 * Can this item move to `next`? The only blocked move is walking away from a
 * bet at its gate without deciding: parking it or marking it done would let a
 * new build item go live without the gate review. "Kill" (retire) goes through
 * the gate review screen, which is the point.
 */
export function checkStatusChange(item: ItemFacts, next: ItemStatus, today: LocalDate): RuleResult {
  if (next === item.status) return OK;
  if (isPastGate(item, today) && next !== "live") {
    return fail("This bet reached its gate. Do the gate review first: continue or kill.");
  }
  return OK;
}
