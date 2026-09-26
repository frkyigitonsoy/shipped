/**
 * Reading tracks and steps for pages and server actions (v2 §3.1–3.2).
 *
 * Not a 'use server' file: these take an already-checked viewer and are
 * never callable from the browser.
 */
import "server-only";
import type { Viewer } from "@/lib/viewer";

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
