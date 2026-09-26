/**
 * What notifications should exist, and what they say, as pure functions.
 *
 * /api/tick (app/api/tick/route.ts) is the impure part: it reads the database,
 * calls these functions, writes rows and sends pushes. Keeping the decisions
 * here means the tricky logic (time zones, dedupe keys, staleness) is tested
 * without a database (tests/tick.test.ts, ADR 0012).
 *
 * Key idea: every notification has a **dedupe key** that names it uniquely
 * ("morning:2026-09-26", "plan:<id>"). The table has unique(user_id, dedupe_key)
 * and the scheduler inserts with "on conflict do nothing", so building the same
 * rows twice (two ticks in one minute, a retry after a crash) creates nothing
 * new. That's what "idempotent" means here (ADR 0008).
 */
import { formatInstant, localDate, localDayOfWeek, zonedToUtc, type LocalDate } from "./time";

export type NotificationKind =
  | "morning"
  | "evening"
  | "review"
  | "plan"
  | "stuck_timer"
  | "gate_due"
  | "park_review"
  | "block_timer";

/** A row ready to insert into public.notifications (the database fills id, sent_at, error). */
export type NewNotification = {
  user_id: string;
  kind: NotificationKind;
  dedupe_key: string;
  fire_at: string; // ISO 8601 instant in UTC
  title: string;
  body: string;
  url: string;
};

/** The parts of a settings row the scheduler needs. */
export type UserSchedule = {
  user_id: string;
  timezone: string;
  morning_time: string;
  evening_time: string;
  review_dow: number;
  review_time: string;
};

/** The parts of an item the scheduler needs (for gate and park reminders). */
export type ScheduleItem = {
  id: string;
  user_id: string;
  /** Does the item's track run 6-week bets? (Gate reminders are for bets only.) */
  runs_bets: boolean;
  status: "live" | "parked" | "retired" | "done";
  title: string;
  cycle_ends_on: LocalDate | null;
  review_on: LocalDate | null;
};

/** The parts of a plan needed to describe it. */
export type PlanFacts = {
  id: string;
  user_id: string;
  trigger_at: string;
  trigger_place: string | null;
  action: string;
};

/** Gate and parked-item reminders go out at 09:00 local on their day (spec §7.1). */
export const DAY_REMINDER_TIME = "09:00";
/** A notification more than 2 hours late is skipped, not sent (spec §7.2). */
export const STALE_AFTER_MS = 2 * 60 * 60 * 1000;
/** Length of a freeze-protocol timer. */
export const TIMER_MINUTES = 10;
/**
 * How long after a timer ends its screen still offers "Log it / Another 10"
 * (e.g. when you tap the "10 minutes done" push a while later). Matches the
 * 2-hour stale rule: a push older than that is never delivered anyway.
 */
export const TIMER_RESUME_MS = STALE_AFTER_MS;

export const COPY = {
  morningNoPlan: "No plan for today. Take 2 minutes to write one.",
  evening: "Three lines: what moved forward today?",
  review: "Weekly review. Start with last week's priority.",
  stuckTimer: "10 minutes done. Log what moved, or go another 10.",
  gateDue: "Your 6-week bet reached its gate. Decide: continue or kill.",
  parkReview: (title: string) => `Parked item up for review: ${title}.`,
  blockTitle: "Block done",
  blockBody: "Log what moved?",
} as const;

// ---------------------------------------------------------------------------
// Dedupe keys: one function per kind, so the format is defined exactly once.
// ---------------------------------------------------------------------------

export const dedupeKey = {
  morning: (date: LocalDate) => `morning:${date}`,
  evening: (date: LocalDate) => `evening:${date}`,
  review: (date: LocalDate) => `review:${date}`,
  plan: (planId: string) => `plan:${planId}`,
  // A timer is identified by the row that started it (a stuck event, or a plan
  // start). The start instant is part of the key so "another 10" is a new timer.
  timer: (sourceId: string, startedAt: string) => `stuck_timer:${sourceId}:${startedAt}`,
  // The date is part of the key: if the bet continues, its *next* gate is a new notification.
  gateDue: (itemId: string, cycleEndsOn: LocalDate) => `gate_due:${itemId}:${cycleEndsOn}`,
  parkReview: (itemId: string, reviewOn: LocalDate) => `park_review:${itemId}:${reviewOn}`,
  block: (blockId: string) => `block_timer:${blockId}`,
};

// ---------------------------------------------------------------------------
// Step 1 of the tick: "materialise" today's recurring notifications.
// ---------------------------------------------------------------------------

/**
 * Every notification that *should* exist for this user for their local "today".
 * Called every minute; the database discards the ones that already exist.
 *
 * `items` may contain any of the user's items; only the relevant ones produce rows.
 */
export function buildDailyNotifications(settings: UserSchedule, items: ScheduleItem[], now: Date): NewNotification[] {
  const tz = settings.timezone;
  const today = localDate(now, tz);
  const at = (time: string) => zonedToUtc(today, time, tz).toISOString();
  const base = { user_id: settings.user_id };

  const rows: NewNotification[] = [
    {
      ...base,
      kind: "morning",
      dedupe_key: dedupeKey.morning(today),
      fire_at: at(settings.morning_time),
      title: "Today's first step",
      // Placeholder: the real text is written at send time from today's plans,
      // so a plan made at 08:55 still makes the 09:00 message (see morningBody).
      body: COPY.morningNoPlan,
      url: "/",
    },
    {
      ...base,
      kind: "evening",
      dedupe_key: dedupeKey.evening(today),
      fire_at: at(settings.evening_time),
      title: "Shipped log",
      body: COPY.evening,
      url: "/log",
    },
  ];

  if (localDayOfWeek(now, tz) === settings.review_dow) {
    rows.push({
      ...base,
      kind: "review",
      dedupe_key: dedupeKey.review(today),
      fire_at: at(settings.review_time),
      title: "Weekly review",
      body: COPY.review,
      url: "/review",
    });
  }

  for (const item of items) {
    if (item.user_id !== settings.user_id) continue;

    if (item.runs_bets && item.status === "live" && item.cycle_ends_on === today) {
      rows.push({
        ...base,
        kind: "gate_due",
        dedupe_key: dedupeKey.gateDue(item.id, item.cycle_ends_on),
        fire_at: at(DAY_REMINDER_TIME),
        title: "Gate review",
        body: COPY.gateDue,
        url: `/tracks/${item.id}/gate`,
      });
    }

    if (item.status === "parked" && item.review_on === today) {
      rows.push({
        ...base,
        kind: "park_review",
        dedupe_key: dedupeKey.parkReview(item.id, item.review_on),
        fire_at: at(DAY_REMINDER_TIME),
        title: "Parked item",
        body: COPY.parkReview(item.title),
        url: "/tracks",
      });
    }
  }

  return rows;
}

// ---------------------------------------------------------------------------
// Rows created by user actions (not by the tick)
// ---------------------------------------------------------------------------

/** "If 07:30 at my desk, then I open the draft and write the intro." */
export function planSentence(plan: Pick<PlanFacts, "trigger_at" | "trigger_place" | "action">, timeZone: string): string {
  const time = formatInstant(plan.trigger_at, timeZone, "HH:mm");
  const place = plan.trigger_place?.trim();
  const action = plan.action.trim().replace(/[.!\s]+$/, "");
  return `If ${time}${place ? ` ${place}` : ""}, then I ${action}.`;
}

/** The notification for an if-then plan, created (or updated) when the plan is saved. */
export function planNotification(plan: PlanFacts, timeZone: string): NewNotification {
  return {
    user_id: plan.user_id,
    kind: "plan",
    dedupe_key: dedupeKey.plan(plan.id),
    fire_at: new Date(plan.trigger_at).toISOString(),
    title: "If-then plan",
    body: planSentence(plan, timeZone),
    url: `/plans/${plan.id}`,
  };
}

/**
 * The "10 minutes done" notification, created when a timer starts.
 * `url` is where tapping it lands: the stuck screen, or the plan that was started.
 */
export function timerNotification(userId: string, sourceId: string, startedAt: Date, url = "/stuck"): NewNotification {
  const startedIso = startedAt.toISOString();
  return {
    user_id: userId,
    kind: "stuck_timer",
    dedupe_key: dedupeKey.timer(sourceId, startedIso),
    fire_at: new Date(startedAt.getTime() + TIMER_MINUTES * 60_000).toISOString(),
    title: "10 minutes",
    body: COPY.stuckTimer,
    url,
  };
}

/** "Block done. Log what moved?", created when a block starts (v2 §3.3). */
export function blockTimerNotification(userId: string, blockId: string, startedAt: Date, plannedMinutes: number): NewNotification {
  return {
    user_id: userId,
    kind: "block_timer",
    dedupe_key: dedupeKey.block(blockId),
    fire_at: new Date(startedAt.getTime() + plannedMinutes * 60_000).toISOString(),
    title: COPY.blockTitle,
    body: COPY.blockBody,
    url: `/blocks/${blockId}`,
  };
}

/** The morning message: today's first plan, or a nudge to write one. */
export function morningBody(firstPlanToday: PlanFacts | null | undefined, timeZone: string): string {
  return firstPlanToday ? planSentence(firstPlanToday, timeZone) : COPY.morningNoPlan;
}

// ---------------------------------------------------------------------------
// Step 3 of the tick: last-second checks before sending.
// ---------------------------------------------------------------------------

/** "plan:<id>" -> "<id>" (null for any other kind of key). */
export function planIdFromKey(dedupe: string): string | null {
  return dedupe.startsWith("plan:") ? dedupe.slice("plan:".length) : null;
}

/**
 * "stuck_timer:<sourceId>:<startedAt>" -> "<sourceId>" (a stuck event or a plan).
 * The start time contains colons too, but a uuid doesn't, so segment 1 is the id.
 */
export function timerSourceFromKey(dedupe: string): string | null {
  return dedupe.startsWith("stuck_timer:") ? (dedupe.split(":")[1] ?? null) : null;
}

/** "block_timer:<blockId>" -> "<blockId>". */
export function blockIdFromKey(dedupe: string): string | null {
  return dedupe.startsWith("block_timer:") ? dedupe.slice("block_timer:".length) : null;
}

/** "gate_due:<itemId>:<date>" / "park_review:<itemId>:<date>" -> { itemId, date }. */
export function itemRefFromKey(dedupe: string): { itemId: string; date: LocalDate } | null {
  const m = /^(?:gate_due|park_review):([^:]+):(\d{4}-\d{2}-\d{2})$/.exec(dedupe);
  return m ? { itemId: m[1]!, date: m[2]! } : null;
}

/** The date a daily reminder is for: the last segment of its key ("morning:2026-09-26"). */
export function dateFromKey(dedupe: string): LocalDate | null {
  const last = dedupe.split(":").at(-1) ?? "";
  return /^\d{4}-\d{2}-\d{2}$/.test(last) ? last : null;
}

export type SkipContext = {
  settings?: Pick<UserSchedule, "timezone" | "review_dow">;
  /** plan reminders: has the plan been marked done? */
  planDone?: boolean;
  /** 10-minute timers: has the session (or plan) behind it been closed? */
  timerClosed?: boolean;
  /** block timers: was the block already finished or stopped? */
  blockEnded?: boolean;
  /** gate and park reminders: the item as it is now (null = no longer live or parked). */
  item?: Pick<ScheduleItem, "runs_bets" | "status" | "cycle_ends_on" | "review_on"> | null;
};

/**
 * Should a claimed notification still go out? Things can change between the
 * moment a row was created and the minute it fires. Returns a reason to skip,
 * or null to send. (Users can't cancel notification rows themselves; the
 * database only lets them move unsent ones. So the scheduler checks here.)
 */
export function skipReason(row: { kind: string; fire_at: string; dedupe_key: string }, context: SkipContext): string | null {
  if (row.kind === "plan" && context.planDone) return "skipped: plan already done";
  if (row.kind === "stuck_timer" && context.timerClosed) return "skipped: timer stopped";
  if (row.kind === "block_timer" && context.blockEnded) return "skipped: block already finished";
  if (row.kind === "review" && context.settings) {
    const dow = localDayOfWeek(new Date(row.fire_at), context.settings.timezone);
    if (dow !== context.settings.review_dow) return "skipped: review day changed";
  }
  if (row.kind === "gate_due" || row.kind === "park_review") {
    const ref = itemRefFromKey(row.dedupe_key);
    const it = context.item;
    // Only remind about the gate if the bet is still live with *this* gate date
    // (continue moves the date; kill retires it).
    if (row.kind === "gate_due" && !(it && it.runs_bets && it.status === "live" && it.cycle_ends_on === ref?.date)) {
      return "skipped: gate already decided";
    }
    // Only remind about a parked item if it's still parked for review *today*.
    if (row.kind === "park_review" && !(it && it.status === "parked" && it.review_on === ref?.date)) {
      return "skipped: parked item already handled";
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Step 2½ of the tick: skip what's too late to be useful.
// ---------------------------------------------------------------------------

/**
 * Split claimed notifications into "send now" and "too late".
 * After downtime, a burst of stale reminders is worse than a missed one:
 * "Good morning!" at 15:00 is noise. Stale rows are marked sent with
 * error = 'stale, skipped' so they show up in the settings log.
 */
export function partitionStale<T extends { fire_at: string }>(rows: T[], now: Date): { fresh: T[]; stale: T[] } {
  const cutoff = now.getTime() - STALE_AFTER_MS;
  const fresh: T[] = [];
  const stale: T[] = [];
  for (const row of rows) {
    (new Date(row.fire_at).getTime() < cutoff ? stale : fresh).push(row);
  }
  return { fresh, stale };
}
