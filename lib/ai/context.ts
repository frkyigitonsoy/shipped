/**
 * The context pack (v2 §5): a compact JSON picture of the owner's current
 * state, given to the model with every request that needs it.
 *
 * It holds ids, titles and short texts only. Never push subscriptions, email
 * addresses, the partner's details or any secret. Target: under ~2,500 tokens.
 */
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { addDays, formatInstant, localDate, localTime, zonedToUtc } from "@/lib/time";

export type ContextPack = {
  now: { date: string; time: string; weekday: string; timezone: string };
  morning_time: string;
  evening_time: string;
  tracks: { id: string; name: string; runs_bets: boolean }[];
  live_items: { id: string; title: string; track: string; track_id: string; why: string | null; next_steps: { id: string; text: string }[] }[];
  open_plans: { id: string; when_local: string; place: string | null; action: string; item_id: string | null; step_id: string | null }[];
  recent_log: { date: string; moved_forward: string }[];
  parked_titles: string[];
};

/** Everything a proposal may reference by id, for the "unknown id" check. */
export type KnownIds = { tracks: Set<string>; items: Set<string>; steps: Set<string>; plans: Set<string> };

export function knownIds(pack: ContextPack): KnownIds {
  return {
    tracks: new Set(pack.tracks.map((t) => t.id)),
    items: new Set(pack.live_items.map((i) => i.id)),
    steps: new Set(pack.live_items.flatMap((i) => i.next_steps.map((s) => s.id))),
    plans: new Set(pack.open_plans.map((p) => p.id)),
  };
}

export async function buildContextPack(
  db: SupabaseClient<Database>,
  user: { userId: string; tz: string; morning_time: string; evening_time: string },
  now: Date = new Date(),
): Promise<ContextPack> {
  const tz = user.tz;
  const today = localDate(now, tz);
  const weekEnd = zonedToUtc(addDays(today, 8), "00:00", tz).toISOString();

  const [tracksRes, itemsRes, plansRes, logRes] = await Promise.all([
    db.from("tracks").select("id, name, runs_bets, position").eq("user_id", user.userId).eq("status", "active").order("position"),
    db.from("items").select("id, title, why, status, track_id").eq("user_id", user.userId).in("status", ["live", "parked"]),
    db
      .from("plans")
      .select("id, trigger_at, trigger_place, action, item_id, step_id")
      .eq("user_id", user.userId)
      .is("done_at", null)
      .gte("trigger_at", now.toISOString())
      .lt("trigger_at", weekEnd)
      .order("trigger_at")
      .limit(20),
    db
      .from("log_entries")
      .select("entry_date, moved_forward")
      .eq("user_id", user.userId)
      .gte("entry_date", addDays(today, -6))
      .order("entry_date")
      .limit(30),
  ]);

  const tracks = tracksRes.data ?? [];
  const trackName = new Map(tracks.map((t) => [t.id, t.name]));
  const items = itemsRes.data ?? [];
  const live = items.filter((i) => i.status === "live" && trackName.has(i.track_id));

  const stepsRes = live.length
    ? await db
        .from("steps")
        .select("id, item_id, text, position")
        .eq("user_id", user.userId)
        .in("item_id", live.map((i) => i.id))
        .is("done_at", null)
        .order("position")
    : { data: [] };
  const steps = stepsRes.data ?? [];

  return {
    now: { date: today, time: localTime(now, tz), weekday: formatInstant(now, tz, "EEEE"), timezone: tz },
    morning_time: user.morning_time.slice(0, 5),
    evening_time: user.evening_time.slice(0, 5),
    tracks: tracks.map((t) => ({ id: t.id, name: t.name, runs_bets: t.runs_bets })),
    live_items: live.map((i) => ({
      id: i.id,
      title: i.title,
      track: trackName.get(i.track_id) ?? "",
      track_id: i.track_id,
      why: clip(i.why, 200),
      next_steps: steps
        .filter((s) => s.item_id === i.id)
        .slice(0, 3)
        .map((s) => ({ id: s.id, text: s.text })),
    })),
    open_plans: (plansRes.data ?? []).map((p) => ({
      id: p.id,
      when_local: `${localDate(new Date(p.trigger_at), tz)}T${localTime(new Date(p.trigger_at), tz)}`,
      place: p.trigger_place,
      action: clip(p.action, 200)!,
      item_id: p.item_id,
      step_id: p.step_id,
    })),
    recent_log: (logRes.data ?? []).map((e) => ({ date: e.entry_date, moved_forward: clip(e.moved_forward, 200)! })),
    parked_titles: items.filter((i) => i.status === "parked").map((i) => i.title).slice(0, 20),
  };
}

function clip(text: string | null, max: number): string | null {
  if (text == null) return null;
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}
