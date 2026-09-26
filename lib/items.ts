/**
 * Writing items, shared by the item forms (lib/actions/items.ts) and by
 * accepting AI proposals (lib/actions/proposals.ts): one path for writes
 * (v2 principle 2), so AI-originated writes obey every v1 rule unchanged.
 *
 * Not a 'use server' file on purpose: these take an already-checked viewer and
 * must never be callable directly from the browser. Callers refresh pages.
 */
import "server-only";
import type { z } from "zod";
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
import type { newItemSchema, Resolution } from "@/lib/schemas";
import { dbFailure } from "@/lib/db-errors";
import { refreshAll } from "@/lib/refresh";
import type { Viewer } from "@/lib/viewer";
import type { Database } from "@/lib/supabase/database.types";
import { fail, ok, type ActionResult } from "@/lib/actions/result";

type ItemUpdate = Database["public"]["Tables"]["items"]["Update"];
export type NewItemInput = z.infer<typeof newItemSchema>;

/** The user's live items: all the rules need to know about "who is in the way". */
async function liveItems(viewer: Viewer): Promise<ItemFacts[]> {
  const { data } = await viewer.supabase
    .from("items")
    .select("id, track_id, status, title, cycle_ends_on, tracks(runs_bets)")
    .eq("status", "live");
  return (data ?? []).map(({ tracks, ...i }) => ({ ...i, runs_bets: tracks?.runs_bets ?? false }));
}

/** An item with the facts of its track (name, bets on or off, active or archived). */
export async function findItem(viewer: Viewer, id: string) {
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
export type Demotion =
  | { kind: "park"; park_reason: string; review_on: string }
  | { kind: "retire"; lesson: string }
  | { kind: "done" };

/** The database changes that move an item to parked / retired / done. */
export function demotion(resolution: Demotion): { status: ItemStatus; update: ItemUpdate } {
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
export async function makeRoom(viewer: Viewer, track: TrackRef, candidateId: string | undefined, resolution: Resolution | undefined) {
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

/** Create an item (live or parked), making room in its track first if asked to. */
export async function createItemCore(viewer: Viewer, input: NewItemInput): Promise<ActionResult<{ id: string }>> {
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
  return ok({ id: data.id });
}


/** Park, retire or finish one item, after checking every rule. */
export async function demote(viewer: Viewer, id: string, resolution: Demotion): Promise<ActionResult<null>> {
  const item = await findItem(viewer, id);
  if (!item) return fail("That item doesn't exist.");

  const checked = checkDemotion(viewer, item, resolution);
  if (!checked.ok) return checked;

  const { error } = await viewer.supabase.from("items").update(demotion(resolution).update).eq("id", item.id);
  if (error) return dbFailure("demote", error);
  return ok(null);
}
