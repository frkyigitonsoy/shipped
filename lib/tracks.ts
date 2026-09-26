/**
 * Reading tracks and steps for pages and server actions (v2 §3.1–3.2).
 *
 * Not a 'use server' file: these take an already-checked viewer and are
 * never callable from the browser.
 */
import "server-only";
import type { z } from "zod";
import { dbFailure } from "@/lib/db-errors";
import { ARCHIVE_PARK_REASON, checkArchive, checkTrackCap, checkTrackName, defaultReviewOn, isPastGate } from "@/lib/rules";
import type { newTrackSchema } from "@/lib/schemas";
import type { Viewer } from "@/lib/viewer";
import { fail, ok, type ActionResult } from "@/lib/actions/result";

export type TrackRow = {
  id: string;
  name: string;
  description: string | null;
  position: number;
  status: "active" | "archived";
  runs_bets: boolean;
  archive_reason: string | null;
  archived_at: string | null;
};

const TRACK_COLUMNS = "id, name, description, position, status, runs_bets, archive_reason, archived_at";

/** Every track of the viewer, active first in position order, then archived (newest first). */
export async function loadTracks(viewer: Pick<Viewer, "supabase">): Promise<TrackRow[]> {
  const { data } = await viewer.supabase.from("tracks").select(TRACK_COLUMNS).order("position").order("created_at");
  const rows = (data ?? []) as TrackRow[];
  const active = rows.filter((t) => t.status === "active");
  const archived = rows
    .filter((t) => t.status === "archived")
    .sort((a, b) => (b.archived_at ?? "").localeCompare(a.archived_at ?? ""));
  return [...active, ...archived];
}

export async function loadActiveTracks(viewer: Pick<Viewer, "supabase">): Promise<TrackRow[]> {
  return (await loadTracks(viewer)).filter((t) => t.status === "active");
}

export type StepRow = { id: string; item_id: string; position: number; text: string; done_at: string | null; source: string };

/** For each item: its next undone step and how many more are waiting. */
export type NextStep = { next: StepRow | null; more: number };

export async function loadNextSteps(viewer: Pick<Viewer, "supabase">, itemIds: string[]): Promise<Map<string, NextStep>> {
  const out = new Map<string, NextStep>();
  if (itemIds.length === 0) return out;
  const { data } = await viewer.supabase
    .from("steps")
    .select("id, item_id, position, text, done_at, source")
    .in("item_id", itemIds)
    .is("done_at", null)
    .order("position");
  for (const id of itemIds) {
    const undone = (data ?? []).filter((s) => s.item_id === id);
    out.set(id, { next: undone[0] ?? null, more: Math.max(0, undone.length - 1) });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Writes shared by the Tracks screen (lib/actions/tracks.ts) and by accepting
// a capture's suggest_track proposal (one path for writes).
// ---------------------------------------------------------------------------

/**
 * Archive one track: its live item is parked first ("track archived", review
 * in 30 days), because nothing may stay live in an archived track. A bet at its
 * gate must get its gate review first, as everywhere else.
 */
export async function archiveTrackCore(viewer: Viewer, id: string, reason: string): Promise<ActionResult<null>> {
  const rule = checkArchive(reason);
  if (!rule.ok) return rule;

  const { data: track } = await viewer.supabase.from("tracks").select("id, name, status, runs_bets").eq("id", id).maybeSingle();
  if (!track) return fail("That track doesn't exist.");
  if (track.status === "archived") return ok(null);

  const { data: live } = await viewer.supabase
    .from("items")
    .select("id, track_id, status, title, cycle_ends_on")
    .eq("track_id", id)
    .eq("status", "live")
    .maybeSingle();
  if (live && isPastGate({ ...live, runs_bets: track.runs_bets }, viewer.today)) {
    return fail(`"${live.title}" reached its six-week gate. Do the gate review first, then archive the track.`);
  }
  if (live) {
    const { error } = await viewer.supabase
      .from("items")
      .update({ status: "parked", park_reason: ARCHIVE_PARK_REASON, review_on: defaultReviewOn(viewer.today) })
      .eq("id", live.id)
      .eq("status", "live");
    if (error) return dbFailure("archiveTrack: park", error);
  }

  const { error } = await viewer.supabase.from("tracks").update({ status: "archived", archive_reason: reason.trim() }).eq("id", id);
  if (error) return dbFailure("archiveTrack", error);
  return ok(null);
}

/** Add a track (up to the cap; the picker may archive one in the same step). */
export async function createTrackCore(viewer: Viewer, input: z.infer<typeof newTrackSchema>): Promise<ActionResult<{ id: string }>> {
  // Check everything first, as if the picked track were already archived, so a
  // refused name never leaves that track archived for nothing.
  const tracks = await loadTracks(viewer);
  const active = tracks.filter((t) => t.status === "active" && t.id !== input.archive_id);
  const cap = checkTrackCap(active.length, viewer.settings.max_active_tracks);
  if (!cap.ok) return cap;
  const name = checkTrackName(input.name, active);
  if (!name.ok) return name;
  if (input.archive_id) {
    const reason = checkArchive(input.archive_reason);
    if (!reason.ok) return reason;
  }

  // Full? The picker archives one in the same step.
  if (input.archive_id) {
    const archived = await archiveTrackCore(viewer, input.archive_id, input.archive_reason ?? "");
    if (!archived.ok) return archived;
  }

  const position = Math.max(-1, ...active.map((t) => t.position)) + 1;
  const { data, error } = await viewer.supabase
    .from("tracks")
    .insert({
      user_id: viewer.userId,
      name: input.name,
      description: input.description ?? null,
      runs_bets: input.runs_bets,
      position,
    })
    .select("id")
    .single();
  if (error) return dbFailure("createTrack", error);
  return ok({ id: data.id });
}

