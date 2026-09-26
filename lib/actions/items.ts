"use server";
/**
 * Server actions for items: create, park, retire, mark done, make live.
 *
 * Every action follows the same five steps (ADR 0010):
 *   1. who is asking?         findViewer(): logged in, with *their* today
 *   2. is the input well-formed?   zod schema from lib/schemas.ts
 *   3. does it respect the rules?  lib/rules.ts (friendly layer of ADR 0006)
 *   4. write, as the user          RLS applies; the database is the last guard
 *   5. refresh pages, return {ok}  or {ok:false, message} for the UI to show
 *
 * "Making room" (the forced dialog): if a track already has a live item, the
 * UI asks what to do with it first (park / retire / done). That choice arrives
 * here as a `resolution`, and we demote the current item *before* promoting
 * the new one, so there is never a moment with two live items (ADR 0006).
 */
import { checkBetGates, cycleEndsOn } from "@/lib/rules";
import {
  firstIssue,
  formToObject,
  gateDecisionSchema,
  itemIdSchema,
  makeLiveSchema,
  newItemSchema,
  parkSchema,
  resolutionFromForm,
  retireSchema,
} from "@/lib/schemas";
import { dbFailure } from "@/lib/db-errors";
import { createItemCore, demote, findItem, makeRoom } from "@/lib/items";
import { refreshAll } from "@/lib/refresh";
import { findViewer } from "@/lib/viewer";
import type { Database } from "@/lib/supabase/database.types";
import { fail, ok, type FormState } from "./result";

type ItemUpdate = Database["public"]["Tables"]["items"]["Update"];

const NOT_LOGGED_IN = "You've been logged out. Log in again and retry.";

export async function createItem(_prev: FormState<{ id: string }>, form: FormData): Promise<FormState<{ id: string }>> {
  const viewer = await findViewer();
  if (!viewer) return fail(NOT_LOGGED_IN);

  const fields = formToObject(form);
  const parsed = newItemSchema.safeParse({ ...fields, resolution: resolutionFromForm(fields) });
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const result = await createItemCore(viewer, parsed.data);
  if (result.ok) refreshAll();
  return result;
}

export async function makeItemLive(_prev: FormState, form: FormData): Promise<FormState> {
  const viewer = await findViewer();
  if (!viewer) return fail(NOT_LOGGED_IN);

  const fields = formToObject(form);
  const parsed = makeLiveSchema.safeParse({ id: fields.id, gates: fields.gates, resolution: resolutionFromForm(fields) });
  if (!parsed.success) return fail(firstIssue(parsed.error));

  const item = await findItem(viewer, parsed.data.id);
  if (!item) return fail("That item doesn't exist.");
  if (item.status === "live") return ok(null);
  if (item.track.status !== "active") return fail(`"${item.track.name}" is archived. Restore the track first.`);

  // Going live in a bets track needs gates; a parked item may not have them yet.
  const gates = parsed.data.gates ?? item.gates;
  if (item.runs_bets) {
    const rule = checkBetGates(gates);
    if (!rule.ok) return rule;
  }

  const room = await makeRoom(viewer, item.track, item.id, parsed.data.resolution);
  if (!room.ok) return room;

  const update: ItemUpdate = { status: "live", park_reason: null, review_on: null };
  // Going live starts a new 6-week bet: the gate is 42 days from today.
  if (item.runs_bets) {
    update.cycle_ends_on = cycleEndsOn(viewer.today);
    update.gates = gates;
  }

  const { error } = await viewer.supabase.from("items").update(update).eq("id", item.id);
  if (error) return dbFailure("makeItemLive", error);
  refreshAll();
  return ok(null);
}

export async function parkItem(_prev: FormState, form: FormData): Promise<FormState> {
  const viewer = await findViewer();
  if (!viewer) return fail(NOT_LOGGED_IN);

  const parsed = parkSchema.safeParse(formToObject(form));
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const result = await demote(viewer, parsed.data.id, { kind: "park", park_reason: parsed.data.park_reason, review_on: parsed.data.review_on });
  if (result.ok) refreshAll();
  return result;
}

export async function retireItem(_prev: FormState, form: FormData): Promise<FormState> {
  const viewer = await findViewer();
  if (!viewer) return fail(NOT_LOGGED_IN);

  const parsed = retireSchema.safeParse(formToObject(form));
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const result = await demote(viewer, parsed.data.id, { kind: "retire", lesson: parsed.data.lesson });
  if (result.ok) refreshAll();
  return result;
}

export async function markItemDone(_prev: FormState, form: FormData): Promise<FormState> {
  const viewer = await findViewer();
  if (!viewer) return fail(NOT_LOGGED_IN);

  const parsed = itemIdSchema.safeParse(formToObject(form));
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const result = await demote(viewer, parsed.data.id, { kind: "done" });
  if (result.ok) refreshAll();
  return result;
}

/**
 * The gate review of a 6-week bet (spec §1.6, §9.2; any track with bets on): continue or kill, with a note.
 *   continue -> a new 6-week cycle starts today (the gate moves 42 days out);
 *   kill     -> the bet is retired, with its lesson.
 * This is the one way to move a bet that has reached its gate (see checkStatusChange).
 */
export async function decideGate(_prev: FormState, form: FormData): Promise<FormState> {
  const viewer = await findViewer();
  if (!viewer) return fail(NOT_LOGGED_IN);

  const parsed = gateDecisionSchema.safeParse(formToObject(form));
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const input = parsed.data;

  const item = await findItem(viewer, input.id);
  if (!item) return fail("That item doesn't exist.");
  if (!item.runs_bets || item.status !== "live") return fail("Only a live bet has a gate review.");

  const update: ItemUpdate =
    input.decision === "continue"
      ? { gate_decision: "continue", gate_note: input.gate_note, cycle_ends_on: cycleEndsOn(viewer.today) }
      : { gate_decision: "kill", gate_note: input.gate_note, status: "retired", lesson: input.lesson! };

  const { error } = await viewer.supabase.from("items").update(update).eq("id", item.id);
  if (error) return dbFailure("decideGate", error);
  refreshAll();
  return ok(null);
}

