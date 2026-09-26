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

export type ItemStatus = "live" | "parked" | "retired" | "done";
export type TrackStatus = "active" | "archived";

/** A track is a row the owner creates, renames, reorders and archives (v2 §3.1, ADR 0015). */
export type TrackFacts = {
  id: string;
  name: string;
  runs_bets: boolean;
  status: TrackStatus;
};

/** The four tracks every user starts with (the migration and the signup trigger seed them). */
export const DEFAULT_TRACKS = [
  { name: "Cash", description: "Paid work from skills you already have", runs_bets: false },
  { name: "Build", description: "One product bet, six weeks at a time", runs_bets: true },
  { name: "Signal", description: "One public output per week", runs_bets: false },
  { name: "Family business", description: "Work for the family business", runs_bets: false },
] as const;

/** settings.max_active_tracks may be 1–6 (default 4). */
export const MIN_TRACK_CAP = 1;
export const MAX_TRACK_CAP = 6;
export const DEFAULT_TRACK_CAP = 4;
export const TRACK_NAME_MIN = 2;
export const TRACK_NAME_MAX = 40;

/** A bet runs six weeks, then must pass its continue/kill gate. */
export const BET_CYCLE_DAYS = 42;
/** Default distance to a parked item's review date. */
export const DEFAULT_PARK_DAYS = 30;
/** The park reason written when an item's track is archived. */
export const ARCHIVE_PARK_REASON = "track archived";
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
  track_id: string;
  status: ItemStatus;
  title?: string;
  cycle_ends_on?: LocalDate | null;
  /** Does the item's track run 6-week bets? (From its track row.) */
  runs_bets?: boolean;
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

/** The live item in the track `trackId`, if there is one (ignoring `exceptId`). */
export function liveItemIn<T extends Pick<ItemFacts, "id" | "track_id" | "status">>(items: T[], trackId: string, exceptId?: string): T | undefined {
  return items.find((i) => i.track_id === trackId && i.status === "live" && i.id !== exceptId);
}

/**
 * Can an item go live in the track `trackId`? Not if another item there is
 * already live. The UI turns this refusal into the "park, retire or finish the
 * current one" dialog; the database's partial unique index is the last line of defence.
 */
export function checkCanGoLive(items: ItemFacts[], trackId: string, trackName: string, candidateId?: string): RuleResult {
  const current = liveItemIn(items, trackId, candidateId);
  if (current) {
    const name = current.title ? `"${current.title}"` : "another item";
    return fail(`${trackName} already has a live item: ${name}. Park it, retire it or mark it done first.`);
  }
  return OK;
}

// ---------------------------------------------------------------------------
// Tracks: a cap on active tracks, unique names, archiving needs a reason
// ---------------------------------------------------------------------------

/** Mirrors the tracks_guard trigger: creating or restoring a track needs a free slot. */
export function checkTrackCap(activeCount: number, cap: number): RuleResult {
  if (activeCount >= cap) {
    return fail(
      `You have ${activeCount} active ${activeCount === 1 ? "track" : "tracks"}, the most your settings allow (${cap}). Archive one first, or raise the limit in Settings.`,
    );
  }
  return OK;
}

/** Name length and "no two active tracks share a name" (case-insensitive). */
export function checkTrackName(name: string | null | undefined, activeTracks: Pick<TrackFacts, "id" | "name">[], exceptId?: string): RuleResult {
  const trimmed = (name ?? "").trim();
  if (trimmed.length < TRACK_NAME_MIN) return fail(`Give the track a name (at least ${TRACK_NAME_MIN} characters).`);
  if (trimmed.length > TRACK_NAME_MAX) return fail(`Keep the name under ${TRACK_NAME_MAX} characters.`);
  const clash = activeTracks.find((t) => t.id !== exceptId && t.name.trim().toLowerCase() === trimmed.toLowerCase());
  if (clash) return fail(`You already have an active track called "${clash.name}".`);
  return OK;
}

export function checkArchive(reason: string | null | undefined): RuleResult {
  if (isBlank(reason)) return fail("Say why you're archiving this track. One line is enough.");
  return OK;
}

/** Is the cap legal, and not below what's already active? */
export function checkCapChange(cap: number, activeCount: number): RuleResult {
  if (!Number.isInteger(cap) || cap < MIN_TRACK_CAP || cap > MAX_TRACK_CAP) {
    return fail(`Pick between ${MIN_TRACK_CAP} and ${MAX_TRACK_CAP} active tracks.`);
  }
  if (cap < activeCount) return fail(`You have ${activeCount} active tracks. Archive some before lowering the limit to ${cap}.`);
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
// 6-week bets (any track with runs_bets on)
// ---------------------------------------------------------------------------

/** The gate date for a bet that goes live on `today`. */
export function cycleEndsOn(today: LocalDate): LocalDate {
  return addDays(today, BET_CYCLE_DAYS);
}

/**
 * A live item in a bets track must have its continue/kill gates written before
 * it goes live (mirrors the items_guard trigger).
 */
export function checkBetGates(gates: string | null | undefined): RuleResult {
  if (isBlank(gates)) {
    return fail("Write the gates first: 'Continue if… / Kill if…'. Decide now, while you're calm.");
  }
  return OK;
}

/**
 * A live bet whose gate date has arrived. Until its gate review is done
 * (continue or kill), nothing else can take its slot.
 */
export function isPastGate(item: ItemFacts, today: LocalDate): boolean {
  return (
    item.runs_bets === true &&
    item.status === "live" &&
    item.cycle_ends_on != null &&
    item.cycle_ends_on <= today
  );
}

/**
 * Can this item move to `next`? The only blocked move is walking away from a
 * bet at its gate without deciding: parking it or marking it done would let a
 * new item take the slot without the gate review. "Kill" (retire) goes through
 * the gate review screen, which is the point.
 */
export function checkStatusChange(item: ItemFacts, next: ItemStatus, today: LocalDate): RuleResult {
  if (next === item.status) return OK;
  if (isPastGate(item, today) && next !== "live") {
    return fail("This bet reached its gate. Do the gate review first: continue or kill.");
  }
  return OK;
}
