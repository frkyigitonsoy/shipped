/**
 * Loading a notification's facts from the database (v2 §9.3), for the tick
 * (service role, any user) and the Settings preview (as you). Queries filter by
 * user_id explicitly, because the service role sees every user's rows.
 */
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { rampFor } from "@/lib/ramp";
import { planIdFromKey } from "@/lib/schedule";
import { dayBounds, formatInstant, localDate, localTime } from "@/lib/time";
import { eveningFacts, morningFacts, type NotifyFacts } from "./facts";

type Db = SupabaseClient<Database>;
type User = { user_id: string; timezone: string; ramp_level: number };

export async function loadNotifyFacts(db: Db, user: User, row: { kind: string; fire_at: string; dedupe_key: string }): Promise<NotifyFacts | null> {
  const tz = user.timezone;
  const at = new Date(row.fire_at);
  const date = localDate(at, tz);
  const { start, end } = dayBounds(date, tz);
  const u = user.user_id;
  const hhmm = (iso: string) => localTime(new Date(iso), tz);

  if (row.kind === "morning") {
    const since = new Date(at.getTime() - 36 * 3_600_000).toISOString();
    const [log, plans, items, tracks] = await Promise.all([
      db.from("log_entries").select("first_step, created_at").eq("user_id", u).gte("created_at", since).order("created_at", { ascending: false }).limit(1).maybeSingle(),
      db.from("plans").select("trigger_at, action, done_at").eq("user_id", u).gte("trigger_at", start).lt("trigger_at", end).order("trigger_at"),
      db.from("items").select("id, title, status, track_id, cycle_ends_on, review_on").eq("user_id", u).in("status", ["live", "parked"]),
      db.from("tracks").select("id, name, runs_bets, status, position").eq("user_id", u).eq("status", "active").order("position"),
    ]);
    const trackById = new Map((tracks.data ?? []).map((t) => [t.id, t]));
    const live = (items.data ?? []).filter((i) => i.status === "live" && trackById.has(i.track_id));
    const steps = live.length
      ? (await db.from("steps").select("item_id, text, position").eq("user_id", u).in("item_id", live.map((i) => i.id)).is("done_at", null).order("position")).data ?? []
      : [];
    const ordered = [...live].sort((a, b) => (trackById.get(a.track_id)!.position ?? 0) - (trackById.get(b.track_id)!.position ?? 0));
    return morningFacts({
      weekday: formatInstant(at, tz, "EEEE"),
      recentLog: log.data,
      plansToday: (plans.data ?? []).map((p) => ({ time: hhmm(p.trigger_at), action: p.action, done: p.done_at !== null })),
      rampLevel: user.ramp_level,
      liveItems: ordered.map((i) => ({
        title: i.title,
        track: trackById.get(i.track_id)!.name,
        next_step: steps.find((s) => s.item_id === i.id)?.text ?? null,
        runs_bets: trackById.get(i.track_id)!.runs_bets,
      })),
      gateDueToday: live.filter((i) => trackById.get(i.track_id)!.runs_bets && i.cycle_ends_on === date).map((i) => i.title),
      parkReviewToday: (items.data ?? []).filter((i) => i.status === "parked" && i.review_on === date).map((i) => i.title),
    });
  }

  if (row.kind === "plan") {
    const planId = planIdFromKey(row.dedupe_key);
    if (!planId) return null;
    const { data: plan } = await db
      .from("plans")
      .select("id, trigger_at, trigger_place, action, item_id, step_id, items(title, why), steps(text)")
      .eq("user_id", u)
      .eq("id", planId)
      .maybeSingle();
    if (!plan) return null;
    const weekAgo = new Date(at.getTime() - 7 * 86_400_000).toISOString();
    const [stuck, next] = await Promise.all([
      plan.item_id
        ? db.from("stuck_events").select("id", { count: "exact", head: true }).eq("user_id", u).eq("item_id", plan.item_id).gte("started_at", weekAgo)
        : Promise.resolve({ count: 0 }),
      db
        .from("plans")
        .select("trigger_at, action")
        .eq("user_id", u)
        .is("done_at", null)
        .gt("trigger_at", plan.trigger_at)
        .lt("trigger_at", end)
        .order("trigger_at")
        .limit(1)
        .maybeSingle(),
    ]);
    return {
      kind: "plan",
      time: hhmm(plan.trigger_at),
      place: plan.trigger_place,
      action: plan.action,
      item: plan.items ? { title: plan.items.title, why: plan.items.why } : null,
      step: plan.steps?.text ?? null,
      stuck_on_item_last_7_days: (stuck.count ?? 0) > 0,
      next_plan_today: next.data ? { time: hhmm(next.data.trigger_at), action: next.data.action } : null,
    };
  }

  if (row.kind === "evening") {
    const [blocks, steps, plans, log] = await Promise.all([
      db.from("blocks").select("completed").eq("user_id", u).eq("completed", true).gte("started_at", start).lt("started_at", end),
      db.from("steps").select("text").eq("user_id", u).gte("done_at", start).lt("done_at", end).order("done_at"),
      db.from("plans").select("action, done_at").eq("user_id", u).gte("trigger_at", start).lt("trigger_at", end).order("trigger_at"),
      db.from("log_entries").select("first_step").eq("user_id", u).eq("entry_date", date),
    ]);
    const { floor } = rampFor(user.ramp_level);
    return eveningFacts({
      blocks_completed_today: (blocks.data ?? []).length,
      floor,
      steps_done_today: (steps.data ?? []).map((s) => s.text),
      plans_done_today: (plans.data ?? []).filter((p) => p.done_at).map((p) => p.action),
      plans_not_done_today: (plans.data ?? []).filter((p) => !p.done_at).map((p) => p.action),
      log_written_today: (log.data ?? []).length > 0,
      log_has_first_step: (log.data ?? []).some((e) => Boolean(e.first_step?.trim())),
    });
  }
  return null;
}
