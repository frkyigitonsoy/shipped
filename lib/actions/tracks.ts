"use server";
/**
 * Tracks as data (v2 §3.1, §4.1, ADR 0015): add, edit, reorder, archive, restore.
 *
 * The same rules live in three places, as with items (ADR 0006): these actions
 * check lib/rules.ts first for a friendly message, and the tracks_guard trigger
 * in 0003_v2.sql refuses anything that slips past (the active-track cap, an
 * archive that would strand a live item, bets switched on without gates).
 * Tracks are never deleted: archived ones stay, and can be restored.
 */
import { dbFailure } from "@/lib/db-errors";
import { refreshAll } from "@/lib/refresh";
import { checkBetGates, checkTrackCap, checkTrackName, cycleEndsOn } from "@/lib/rules";
import { archiveTrackSchema, editTrackSchema, firstIssue, formToObject, moveSchema, newTrackSchema, trackIdSchema } from "@/lib/schemas";
import { archiveTrackCore, createTrackCore, loadTracks } from "@/lib/tracks";
import { findViewer } from "@/lib/viewer";
import { fail, ok, type FormState } from "./result";

const NOT_LOGGED_IN = "You've been logged out. Log in again and retry.";

export async function createTrack(_prev: FormState<{ id: string }>, form: FormData): Promise<FormState<{ id: string }>> {
  const viewer = await findViewer();
  if (!viewer) return fail(NOT_LOGGED_IN);

  const parsed = newTrackSchema.safeParse(formToObject(form));
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const result = await createTrackCore(viewer, parsed.data);
  if (result.ok) refreshAll();
  return result;
}

export async function updateTrack(_prev: FormState, form: FormData): Promise<FormState> {
  const viewer = await findViewer();
  if (!viewer) return fail(NOT_LOGGED_IN);

  const parsed = editTrackSchema.safeParse(formToObject(form));
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const input = parsed.data;

  const tracks = await loadTracks(viewer);
  const track = tracks.find((t) => t.id === input.id);
  if (!track) return fail("That track doesn't exist.");
  if (track.status === "active") {
    const name = checkTrackName(input.name, tracks.filter((t) => t.status === "active"), track.id);
    if (!name.ok) return name;
  }

  // Turning bets on: the live item becomes a bet, so it needs gates and a gate date.
  if (input.runs_bets && !track.runs_bets) {
    const { data: live } = await viewer.supabase
      .from("items")
      .select("id, title, gates, cycle_ends_on")
      .eq("track_id", track.id)
      .eq("status", "live")
      .maybeSingle();
    if (live) {
      const gates = input.gates ?? live.gates;
      const rule = checkBetGates(gates);
      if (!rule.ok) return fail(`"${live.title}" becomes a 6-week bet. ${rule.message}`);
      const { error } = await viewer.supabase
        .from("items")
        .update({ gates, cycle_ends_on: live.cycle_ends_on ?? cycleEndsOn(viewer.today) })
        .eq("id", live.id);
      if (error) return dbFailure("updateTrack: gates", error);
    }
  }

  const { error } = await viewer.supabase
    .from("tracks")
    .update({ name: input.name, description: input.description ?? null, runs_bets: input.runs_bets })
    .eq("id", track.id);
  if (error) return dbFailure("updateTrack", error);
  refreshAll();
  return ok(null);
}

export async function archiveTrack(_prev: FormState, form: FormData): Promise<FormState> {
  const viewer = await findViewer();
  if (!viewer) return fail(NOT_LOGGED_IN);

  const parsed = archiveTrackSchema.safeParse(formToObject(form));
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const result = await archiveTrackCore(viewer, parsed.data.id, parsed.data.archive_reason);
  if (result.ok) refreshAll();
  return result;
}

export async function restoreTrack(_prev: FormState, form: FormData): Promise<FormState> {
  const viewer = await findViewer();
  if (!viewer) return fail(NOT_LOGGED_IN);

  const parsed = trackIdSchema.safeParse(formToObject(form));
  if (!parsed.success) return fail(firstIssue(parsed.error));

  const tracks = await loadTracks(viewer);
  const track = tracks.find((t) => t.id === parsed.data.id);
  if (!track) return fail("That track doesn't exist.");
  if (track.status === "active") return ok(null);
  const active = tracks.filter((t) => t.status === "active");
  const cap = checkTrackCap(active.length, viewer.settings.max_active_tracks);
  if (!cap.ok) return cap;
  const name = checkTrackName(track.name, active, track.id);
  if (!name.ok) return fail(`${name.message} Rename one of them first.`);

  const position = Math.max(-1, ...active.map((t) => t.position)) + 1;
  const { error } = await viewer.supabase.from("tracks").update({ status: "active", position }).eq("id", track.id);
  if (error) return dbFailure("restoreTrack", error);
  refreshAll();
  return ok(null);
}

/** Up/down reordering (no drag and drop, spec §4.1). Positions are renumbered 0, 1, 2… */
export async function moveTrack(_prev: FormState, form: FormData): Promise<FormState> {
  const viewer = await findViewer();
  if (!viewer) return fail(NOT_LOGGED_IN);

  const parsed = moveSchema.safeParse(formToObject(form));
  if (!parsed.success) return fail(firstIssue(parsed.error));

  const active = (await loadTracks(viewer)).filter((t) => t.status === "active");
  const from = active.findIndex((t) => t.id === parsed.data.id);
  if (from === -1) return fail("That track isn't active.");
  const to = parsed.data.direction === "up" ? from - 1 : from + 1;
  if (to < 0 || to >= active.length) return ok(null);

  const order = [...active];
  [order[from], order[to]] = [order[to]!, order[from]!];
  for (const [index, t] of order.entries()) {
    if (t.position === index) continue;
    const { error } = await viewer.supabase.from("tracks").update({ position: index }).eq("id", t.id);
    if (error) return dbFailure("moveTrack", error);
  }
  refreshAll();
  return ok(null);
}
