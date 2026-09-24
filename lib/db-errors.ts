/**
 * Turning database refusals into sentences.
 *
 * When Postgres refuses a write, it says *why* with a code and the name of
 * the rule that fired. The server action has usually caught the problem first
 * with a friendly check (lib/rules.ts), so reaching this file means something
 * slipped past it: a race between two tabs, or a bug. The user still gets a
 * sentence, never a stack trace (spec §12).
 */
import "server-only";
import { fail, unexpected, type ActionResult } from "@/lib/actions/result";

/** The shape of a PostgREST error (supabase-js returns these as plain objects). */
export type DbError = { code?: string; message?: string; details?: string | null; hint?: string | null };

// Postgres error codes we expect, by name (https://www.postgresql.org/docs/current/errcodes-appendix.html).
const UNIQUE_VIOLATION = "23505";
const CHECK_VIOLATION = "23514";
const FOREIGN_KEY_VIOLATION = "23503";
const INSUFFICIENT_PRIVILEGE = "42501";

/** Friendly words for each named constraint in 0001_init.sql. */
const CONSTRAINT_MESSAGES: Record<string, string> = {
  one_live_item_per_track: "That track already has a live item. Park, retire or finish it first.",
  parked_needs_reason_and_date: "Parking needs a reason and a review date.",
  retired_needs_lesson: "Retiring needs a lesson, in one sentence.",
  build_needs_gates: "A build bet needs its gates: 'Continue if… / Kill if…'.",
  live_build_needs_gate_date: "A live bet needs a gate date.",
  items_title_check: "A title needs 3 to 120 characters.",
  plans_item_same_user: "That item doesn't exist.",
  log_entries_item_same_user: "That item doesn't exist.",
  push_subscriptions_endpoint_check: "That push address isn't from a known push service.",
};

export function dbFailure(where: string, error: DbError): ActionResult<never> {
  const text = `${error.message ?? ""} ${error.details ?? ""}`;
  const constraint = Object.keys(CONSTRAINT_MESSAGES).find((name) => text.includes(name));

  if ((error.code === UNIQUE_VIOLATION || error.code === CHECK_VIOLATION || error.code === FOREIGN_KEY_VIOLATION) && constraint) {
    return fail(CONSTRAINT_MESSAGES[constraint]!);
  }
  if (error.code === CHECK_VIOLATION) return fail("That doesn't fit the rules for this field. Check the form and try again.");
  if (error.code === INSUFFICIENT_PRIVILEGE) return fail("You're not allowed to do that. Try logging in again.");
  return unexpected(where, error);
}
