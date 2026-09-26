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
import {
  checkBetGates,
  checkCanGoLive,
  checkPark,
  checkRetire,
  checkStatusChange,
  cycleEndsOn,
  liveItemIn,
  type ItemFacts,
  type ItemStatus,
} from "@/lib/rules";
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
  type Resolution,
} from "@/lib/schemas";
import { dbFailure } from "@/lib/db-errors";
import { refreshAll } from "@/lib/refresh";
import { findViewer, type Viewer } from "@/lib/viewer";
import type { Database } from "@/lib/supabase/database.types";
import { fail, ok, type ActionResult, type FormState } from "./result";

type ItemUpdate = Database["public"]["Tables"]["items"]["Update"];

const NOT_LOGGED_IN = "You've been logged out. Log in again and retry.";

/** The user's live items: all the rules need to know about "who is in the way". */
async function liveItems(viewer: Viewer): Promise<ItemFacts[]> {
  const { data } = await viewer.supabase
    .from("items")
    .select("id, track_id, status, title, cycle_ends_on, tracks(runs_bets)")
    .eq("status", "live");
  return (data ?? []).map(({ tracks, ...i }) => ({ ...i, runs_bets: tracks?.runs_bets ?? false }));
}

/** An item with the facts of its track (name, bets on or off, active or archived). */
async function findItem(viewer: Viewer, id: string) {
  const { data } = await viewer.supabase
    .from("items")
    .select("id, track_id, status, title, cycle_ends_on, gates, tracks(name, runs_bets, status)")
    .eq("id", id)
    .maybeSingle();
  if (!data || !data.tracks) return null;
  const { tracks, ...item } = data;
  return { ...item, runs_bets: tracks.runs_bets, track: { id: item.track_id, name: tracks.name, status: tracks.status } };
}

type TrackRef = { id: string; name: string };

async function findTrack(viewer: Viewer, id: string) {
  const { data } = await viewer.supabase.from("tracks").select("id, name, runs_bets, status").eq("id", id).maybeSingle();
  return data;
}

/**
 * Moving an item out of "live": park it (reason + date), retire it (lesson), or
 * finish it. A Resolution from the forced dialog is the same thing, plus the id
 * of the item the choice was made about.
 */
type Demotion =
  | { kind: "park"; park_reason: string; review_on: string }
  | { kind: "retire"; lesson: string }
  | { kind: "done" };

/** The database changes that move an item to parked / retired / done. */
function demotion(resolution: Demotion): { status: ItemStatus; update: ItemUpdate } {
  switch (resolution.kind) {
    case "park":
      return { status: "parked", update: { status: "parked", park_reason: resolution.park_reason, review_on: resolution.review_on } };
    case "retire":
      return { status: "retired", update: { status: "retired", lesson: resolution.lesson } };
    case "done":
      return { status: "done", update: { status: "done" } };
  }
}

/** Check a status change against every rule, before touching the database. */
function checkDemotion(viewer: Viewer, item: ItemFacts, resolution: Demotion): ActionResult<null> {
  const { status } = demotion(resolution);
  const gate = checkStatusChange(item, status, viewer.today);
  if (!gate.ok) return gate;
  if (resolution.kind === "park") {
    const park = checkPark({ reason: resolution.park_reason, reviewOn: resolution.review_on }, viewer.today);
    if (!park.ok) return park;
  }
  if (resolution.kind === "retire") {
    const retire = checkRetire({ lesson: resolution.lesson });
    if (!retire.ok) return retire;
  }
  return ok(null);
}

/**
 * Make room in `track` for a new live item. If something is live there, it must
 * be demoted using `resolution`; without one, refuse with a friendly message.
 */
async function makeRoom(viewer: Viewer, track: TrackRef, candidateId: string | undefined, resolution: Resolution | undefined) {
  const current = liveItemIn(await liveItems(viewer), track.id, candidateId);
  if (!current) return ok(null);
  if (!resolution) {
    // The UI normally opens the "park, retire or finish" dialog before we get here.
    const rule = checkCanGoLive([current], track.id, track.name, candidateId);
    return rule.ok ? ok(null) : fail(rule.message);
  }
  // The choice must be about the item that's live *now*. If the page was out of
  // date (another tab made something else live), refuse and redraw the page, so
  // the dialog shows the real occupant, instead of demoting the wrong item.
  if (resolution.current_id !== current.id) {
    refreshAll();
    return fail(`Something changed: “${current.title}” is live in this track now. Choose again for it.`);
  }
  const checked = checkDemotion(viewer, current, resolution);
  if (!checked.ok) return checked;

  // .eq("status", "live") guards the last gap: only demote it if it's still live.
  const { data, error } = await viewer.supabase
    .from("items")
    .update(demotion(resolution).update)
    .eq("id", current.id)
    .eq("status", "live")
    .select("id");
  if (error) return dbFailure("makeRoom", error);
  if (!data || data.length === 0) {
    refreshAll();
    return fail("Something changed in this track since you opened this. Have another look.");
  }
  return ok(null);
}

// ---------------------------------------------------------------------------

export async function createItem(_prev: FormState<{ id: string }>, form: FormData): Promise<FormState<{ id: string }>> {
  const viewer = await findViewer();
  if (!viewer) return fail(NOT_LOGGED_IN);

  const fields = formToObject(form);
  const parsed = newItemSchema.safeParse({ ...fields, resolution: resolutionFromForm(fields) });
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const input = parsed.data;

  const track = await findTrack(viewer, input.track_id);
  if (!track) return fail("That track doesn't exist.");
  if (track.status !== "active") return fail(`"${track.name}" is archived. Restore it first.`);

  // A bet is written with its gates on day one.
  if (track.runs_bets && input.status === "live") {
    const gates = checkBetGates(input.gates);
    if (!gates.ok) return gates;
  }

  const row: Database["public"]["Tables"]["items"]["Insert"] = {
    user_id: viewer.userId,
    track_id: track.id,
    title: input.title,
    why: input.why ?? null,
    gates: input.gates ?? null,
    status: input.status,
  };

  if (input.status === "parked") {
    const park = checkPark({ reason: input.park_reason, reviewOn: input.review_on }, viewer.today);
    if (!park.ok) return park;
    row.park_reason = input.park_reason!;
    row.review_on = input.review_on!;
  } else {
    const room = await makeRoom(viewer, track, undefined, input.resolution);
    if (!room.ok) return room;
    if (track.runs_bets) row.cycle_ends_on = cycleEndsOn(viewer.today);
  }

  const { data, error } = await viewer.supabase.from("items").insert(row).select("id").single();
  if (error) return dbFailure("createItem", error);
  refreshAll();
  return ok({ id: data.id });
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
  return demote(viewer, parsed.data.id, { kind: "park", park_reason: parsed.data.park_reason, review_on: parsed.data.review_on });
}

export async function retireItem(_prev: FormState, form: FormData): Promise<FormState> {
  const viewer = await findViewer();
  if (!viewer) return fail(NOT_LOGGED_IN);

  const parsed = retireSchema.safeParse(formToObject(form));
  if (!parsed.success) return fail(firstIssue(parsed.error));
  return demote(viewer, parsed.data.id, { kind: "retire", lesson: parsed.data.lesson });
}

export async function markItemDone(_prev: FormState, form: FormData): Promise<FormState> {
  const viewer = await findViewer();
  if (!viewer) return fail(NOT_LOGGED_IN);

  const parsed = itemIdSchema.safeParse(formToObject(form));
  if (!parsed.success) return fail(firstIssue(parsed.error));
  return demote(viewer, parsed.data.id, { kind: "done" });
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

async function demote(viewer: Viewer, id: string, resolution: Demotion): Promise<ActionResult<null>> {
  const item = await findItem(viewer, id);
  if (!item) return fail("That item doesn't exist.");

  const checked = checkDemotion(viewer, item, resolution);
  if (!checked.ok) return checked;

  const { error } = await viewer.supabase.from("items").update(demotion(resolution).update).eq("id", item.id);
  if (error) return dbFailure("demote", error);
  refreshAll();
  return ok(null);
}
