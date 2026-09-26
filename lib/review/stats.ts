/**
 * The week in numbers (v2 §8.1): deterministic, no AI. Every number the review
 * copilot may mention comes from here, under a stable key such as
 * "plans.completion.morning" (principle 3).
 *
 * `computeWeekStats` is pure (tested on a fixture week in tests/review.test.ts);
 * `loadWeekStats` fetches the rows for one user and calls it.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { levelUpCheck, rampFor, isWeekday } from "@/lib/ramp";
import { addDays, localDate, localTime, zonedToUtc, type LocalDate } from "@/lib/time";

export type Bucket = "morning" | "afternoon" | "evening";
/** morning < 12:00, afternoon 12:00–16:59, evening from 17:00. */
export function bucketOf(time: string): Bucket {
  const hour = Number(time.slice(0, 2));
  return hour < 12 ? "morning" : hour < 17 ? "afternoon" : "evening";
}

const DAY_KEYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;

export type StatsInput = {
  tz: string;
  weekStart: LocalDate; // a Monday
  rampLevel: number;
  /** Local "today", so level-up looks at weekdays that have happened. */
  today: LocalDate;
  tracks: { id: string; name: string }[];
  blocks: { started_at: string; completed: boolean }[];
  stepsDone: { done_at: string }[];
  logEntries: { entry_date: LocalDate }[];
  plans: { created_at: string; trigger_at: string; done_at: string | null }[];
  stuck: { started_at: string; feeling: string; track_id: string | null; finished: boolean | null; chosen_option: number | null }[];
  items: { created_at: string; updated_at: string; status: string; runs_bets: boolean; cycle_ends_on: LocalDate | null }[];
  /** Every local date with any activity, all time (for data_days). */
  activityDates: LocalDate[];
  firstLogDate: LocalDate | null;
};

export type WeekStats = {
  week_start: LocalDate;
  keys: Record<string, number>;
  labels: Record<string, string>;
  data_days: number;
  days: { date: LocalDate; completed: number; floor: number; hit: boolean; weekday: boolean }[];
  ramp: { level: number; floor: number; target: number; eligible: boolean; hits: number; nextLevel: number | null };
};

const pct = (part: number, whole: number) => Math.round((100 * part) / whole);

export function computeWeekStats(input: StatsInput): WeekStats {
  const { tz, weekStart } = input;
  const weekEnd = addDays(weekStart, 7); // exclusive
  const inWeek = (date: LocalDate) => date >= weekStart && date < weekEnd;
  const dateOf = (iso: string) => localDate(new Date(iso), tz);
  const keys: Record<string, number> = {};
  const labels: Record<string, string> = {};
  const put = (key: string, value: number, label: string) => {
    keys[key] = value;
    labels[key] = label;
  };

  // --- Blocks and the ramp ------------------------------------------------------
  const { floor, target, level } = rampFor(input.rampLevel);
  const completedByDate: Record<LocalDate, number> = {};
  for (const b of input.blocks) {
    if (!b.completed) continue;
    const d = dateOf(b.started_at);
    completedByDate[d] = (completedByDate[d] ?? 0) + 1;
  }
  const days = DAY_KEYS.map((_, i) => {
    const date = addDays(weekStart, i);
    const completed = completedByDate[date] ?? 0;
    return { date, completed, floor, hit: completed >= floor, weekday: isWeekday(date) };
  });
  days.forEach((d, i) => put(`blocks.completed.${DAY_KEYS[i]}`, d.completed, `Blocks completed on ${DAY_KEYS[i]}`));
  put("blocks.completed.total", days.reduce((s, d) => s + d.completed, 0), "Blocks completed this week");
  put("ramp.level", level, "Ramp level");
  put("ramp.floor", floor, "Floor (blocks per weekday)");
  put("ramp.target", target, "Target (blocks per weekday)");
  put("blocks.floor_hit_weekdays", days.filter((d) => d.weekday && d.hit).length, "Weekdays that hit the floor");
  const asOf = input.today < addDays(weekStart, 6) ? input.today : addDays(weekStart, 6);
  const check = levelUpCheck(completedByDate, level, asOf);
  put("ramp.level_up_eligible", check.eligible ? 1 : 0, "Level-up suggested (1 = yes)");
  put("ramp.recent_weekday_hits", check.hits, "Floor hit on the last 5 weekdays");

  // --- Steps, log, plans ---------------------------------------------------------
  put("steps.completed", input.stepsDone.filter((s) => inWeek(dateOf(s.done_at))).length, "Steps completed");
  put("log.entries", input.logEntries.filter((e) => inWeek(e.entry_date)).length, "Log entries");
  put("plans.created", input.plans.filter((p) => inWeek(dateOf(p.created_at))).length, "Plans created");
  const scheduled = input.plans.filter((p) => inWeek(dateOf(p.trigger_at)));
  put("plans.scheduled", scheduled.length, "Plans scheduled this week");
  put("plans.completed", scheduled.filter((p) => p.done_at).length, "Plans marked done");
  for (const b of ["morning", "afternoon", "evening"] as const) {
    const inBucket = scheduled.filter((p) => bucketOf(localTime(new Date(p.trigger_at), tz)) === b);
    put(`plans.scheduled.${b}`, inBucket.length, `Plans scheduled in the ${b}`);
    if (inBucket.length > 0) put(`plans.completion.${b}`, pct(inBucket.filter((p) => p.done_at).length, inBucket.length), `% of ${b} plans done`);
  }

  // --- Stuck moments ------------------------------------------------------------
  const stuck = input.stuck.filter((e) => inWeek(dateOf(e.started_at)));
  put("stuck.total", stuck.length, "Times I'm stuck was used");
  const count = (pred: (e: (typeof stuck)[number]) => boolean) => stuck.filter(pred).length;
  for (const f of ["overwhelm", "fear", "no_conviction", "other"]) {
    const n = count((e) => e.feeling === f);
    if (n > 0) put(`stuck.feeling.${f}`, n, `Stuck: ${f.replace("_", " ")}`);
  }
  for (const t of input.tracks) {
    const n = count((e) => e.track_id === t.id);
    if (n > 0) put(`stuck.track.${t.id}`, n, `Stuck on ${t.name}`);
  }
  for (const b of ["morning", "afternoon", "evening"] as const) {
    const n = count((e) => bucketOf(localTime(new Date(e.started_at), tz)) === b);
    if (n > 0) put(`stuck.bucket.${b}`, n, `Stuck in the ${b}`);
  }
  const chose = stuck.filter((e) => e.chosen_option !== null);
  if (chose.length > 0) put("stuck.finished_after_option", pct(chose.filter((e) => e.finished).length, chose.length), "% finished after picking an option");

  // --- Items and gates --------------------------------------------------------------
  put("items.created", input.items.filter((i) => inWeek(dateOf(i.created_at))).length, "Items created");
  for (const s of ["parked", "retired", "done"] as const) {
    put(`items.${s}`, input.items.filter((i) => i.status === s && inWeek(dateOf(i.updated_at))).length, `Items ${s}`);
  }
  put(
    "gates.due",
    input.items.filter((i) => i.status === "live" && i.runs_bets && i.cycle_ends_on != null && i.cycle_ends_on < weekEnd).length,
    "Gate reviews due",
  );

  // --- How much history there is ------------------------------------------------
  const since = input.firstLogDate;
  const data_days = since ? new Set(input.activityDates.filter((d) => d >= since)).size : 0;
  put("data_days", data_days, "Days with any activity so far");

  return {
    week_start: weekStart,
    keys,
    labels,
    data_days,
    days,
    ramp: { level, floor, target, eligible: check.eligible, hits: check.hits, nextLevel: check.nextLevel },
  };
}

export async function loadWeekStats(
  db: SupabaseClient<Database>,
  user: { userId: string; tz: string; rampLevel: number; today: LocalDate },
  weekStart: LocalDate,
): Promise<WeekStats> {
  const tz = user.tz;
  const from = zonedToUtc(weekStart, "00:00", tz).toISOString();
  const to = zonedToUtc(addDays(weekStart, 7), "00:00", tz).toISOString();
  // Level-up looks back up to 5 weekdays, which can start in the week before.
  const blocksFrom = zonedToUtc(addDays(weekStart, -7), "00:00", tz).toISOString();
  const u = user.userId;

  const [tracks, blocks, steps, log, plans, stuck, items, firstLog, allLog, allBlocks, allSteps, allStuck, allPlansDone] = await Promise.all([
    db.from("tracks").select("id, name").eq("user_id", u),
    db.from("blocks").select("started_at, completed").eq("user_id", u).gte("started_at", blocksFrom).lt("started_at", to),
    db.from("steps").select("done_at").eq("user_id", u).gte("done_at", from).lt("done_at", to),
    db.from("log_entries").select("entry_date").eq("user_id", u).gte("entry_date", weekStart).lt("entry_date", addDays(weekStart, 7)),
    db.from("plans").select("created_at, trigger_at, done_at").eq("user_id", u).or(`and(created_at.gte.${from},created_at.lt.${to}),and(trigger_at.gte.${from},trigger_at.lt.${to})`),
    db.from("stuck_events").select("started_at, feeling, finished, chosen_option, items(track_id)").eq("user_id", u).gte("started_at", from).lt("started_at", to),
    db.from("items").select("created_at, updated_at, status, cycle_ends_on, tracks(runs_bets)").eq("user_id", u),
    db.from("log_entries").select("entry_date").eq("user_id", u).order("entry_date").limit(1).maybeSingle(),
    db.from("log_entries").select("entry_date").eq("user_id", u),
    db.from("blocks").select("started_at").eq("user_id", u),
    db.from("steps").select("done_at").eq("user_id", u).not("done_at", "is", null),
    db.from("stuck_events").select("started_at").eq("user_id", u),
    db.from("plans").select("done_at").eq("user_id", u).not("done_at", "is", null),
  ]);

  const day = (iso: string) => localDate(new Date(iso), tz);
  const activityDates = [
    ...(allLog.data ?? []).map((e) => e.entry_date),
    ...(allBlocks.data ?? []).map((b) => day(b.started_at)),
    ...(allSteps.data ?? []).map((s) => day(s.done_at!)),
    ...(allStuck.data ?? []).map((s) => day(s.started_at)),
    ...(allPlansDone.data ?? []).map((p) => day(p.done_at!)),
  ];

  return computeWeekStats({
    tz,
    weekStart,
    rampLevel: user.rampLevel,
    today: user.today,
    tracks: tracks.data ?? [],
    blocks: blocks.data ?? [],
    stepsDone: (steps.data ?? []).filter((s): s is { done_at: string } => s.done_at !== null),
    logEntries: log.data ?? [],
    plans: plans.data ?? [],
    stuck: (stuck.data ?? []).map((e) => ({
      started_at: e.started_at,
      feeling: e.feeling,
      finished: e.finished,
      chosen_option: e.chosen_option,
      track_id: e.items?.track_id ?? null,
    })),
    items: (items.data ?? []).map((i) => ({ ...i, runs_bets: i.tracks?.runs_bets ?? false })),
    activityDates,
    firstLogDate: firstLog.data?.entry_date ?? null,
  });
}
