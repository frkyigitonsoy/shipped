// Spec §11.3–11.5: the scheduler's pure decisions (lib/schedule.ts).
//
// The database part of "exactly once" (unique(user_id, dedupe_key) + the
// claim_due_notifications() function) is exercised against the real database
// in docs/RUNBOOK.md. Here we prove the half that lives in TypeScript: the
// same inputs always produce the same keys, and stale rows are never sent.
import { describe, expect, it } from "vitest";
import {
  blockIdFromKey,
  blockTimerNotification,
  buildDailyNotifications,
  dedupeKey,
  morningBody,
  partitionStale,
  dateFromKey,
  itemRefFromKey,
  planIdFromKey,
  planNotification,
  planSentence,
  skipReason,
  timerNotification,
  timerSourceFromKey,
  type NewNotification,
  type ScheduleItem,
  type UserSchedule,
} from "../lib/schedule";

const USER = "00000000-0000-0000-0000-000000000001";

const settings: UserSchedule = {
  user_id: USER,
  timezone: "Europe/Istanbul",
  morning_time: "09:00:00", // Postgres returns `time` columns with seconds
  evening_time: "21:00:00",
  review_dow: 0, // Sunday
  review_time: "18:00:00",
};

/**
 * A tiny stand-in for `insert ... on conflict (user_id, dedupe_key) do nothing`:
 * the table keeps the first row for each key and ignores later ones.
 */
function insertOnConflictDoNothing(table: Map<string, NewNotification>, rows: NewNotification[]): number {
  let inserted = 0;
  for (const row of rows) {
    const key = `${row.user_id}|${row.dedupe_key}`;
    if (!table.has(key)) {
      table.set(key, row);
      inserted++;
    }
  }
  return inserted;
}

describe("materialise: recurring notifications for 'today'", () => {
  // Saturday 26 Sep 2026, 10:15 in Istanbul.
  const saturday = new Date("2026-09-26T07:15:00Z");

  it("builds morning and evening at the right UTC instants", () => {
    const rows = buildDailyNotifications(settings, [], saturday);
    const byKind = Object.fromEntries(rows.map((r) => [r.kind, r]));
    expect(byKind.morning?.fire_at).toBe("2026-09-26T06:00:00.000Z"); // 09:00 Istanbul
    expect(byKind.evening?.fire_at).toBe("2026-09-26T18:00:00.000Z"); // 21:00 Istanbul
    expect(byKind.morning?.dedupe_key).toBe("morning:2026-09-26");
    expect(byKind.review).toBeUndefined(); // Saturday is not review day
  });

  it("adds the review prompt on the review day only", () => {
    const sunday = new Date("2026-09-27T07:15:00Z");
    const rows = buildDailyNotifications(settings, [], sunday);
    const review = rows.find((r) => r.kind === "review");
    expect(review?.fire_at).toBe("2026-09-27T15:00:00.000Z"); // 18:00 Istanbul
    expect(review?.dedupe_key).toBe("review:2026-09-27");
  });

  it("uses the *local* day around midnight: 00:05 Sunday in Istanbul is still Saturday in UTC", () => {
    const justAfterLocalMidnight = new Date("2026-09-26T21:05:00Z"); // Sun 00:05 Istanbul
    const rows = buildDailyNotifications(settings, [], justAfterLocalMidnight);
    expect(rows.map((r) => r.dedupe_key).sort()).toEqual([
      "evening:2026-09-27",
      "morning:2026-09-27",
      "review:2026-09-27",
    ]);
    expect(rows.find((r) => r.kind === "morning")?.fire_at).toBe("2026-09-27T06:00:00.000Z");
  });

  it("just before local midnight, 'today' is still the old day", () => {
    const beforeMidnight = new Date("2026-09-26T20:59:00Z"); // Sat 23:59 Istanbul
    const keys = buildDailyNotifications(settings, [], beforeMidnight).map((r) => r.dedupe_key);
    expect(keys).toContain("morning:2026-09-26");
    expect(keys).not.toContain("morning:2026-09-27");
  });

  it("adds gate and park reminders at 09:00 on their day, for the right items only", () => {
    const items: ScheduleItem[] = [
      { id: "bet", user_id: USER, runs_bets: true, status: "live", title: "Assay", cycle_ends_on: "2026-09-26", review_on: null },
      { id: "later-bet", user_id: USER, runs_bets: true, status: "live", title: "X", cycle_ends_on: "2026-10-01", review_on: null },
      { id: "idea", user_id: USER, runs_bets: false, status: "parked", title: "Newsletter", cycle_ends_on: null, review_on: "2026-09-26" },
      { id: "done", user_id: USER, runs_bets: false, status: "done", title: "Old", cycle_ends_on: null, review_on: "2026-09-26" },
      { id: "other-user", user_id: "someone-else", runs_bets: false, status: "parked", title: "No", cycle_ends_on: null, review_on: "2026-09-26" },
    ];
    const rows = buildDailyNotifications(settings, items, saturday);
    const extra = rows.filter((r) => r.kind === "gate_due" || r.kind === "park_review");
    expect(extra.map((r) => r.dedupe_key).sort()).toEqual([
      "gate_due:bet:2026-09-26",
      "park_review:idea:2026-09-26",
    ]);
    expect(extra.every((r) => r.fire_at === "2026-09-26T06:00:00.000Z")).toBe(true);
    expect(rows.find((r) => r.kind === "park_review")?.body).toBe("Parked item up for review: Newsletter.");
  });

  it("materialising twice produces one row per dedupe key", () => {
    const table = new Map<string, NewNotification>();
    const first = insertOnConflictDoNothing(table, buildDailyNotifications(settings, [], saturday));
    // A minute later, the next tick builds the same rows again…
    const second = insertOnConflictDoNothing(
      table,
      buildDailyNotifications(settings, [], new Date(saturday.getTime() + 60_000)),
    );
    expect(first).toBe(2);
    expect(second).toBe(0); // …and the table ignores all of them.
    expect(table.size).toBe(2);
  });

  it("the same inputs always produce identical rows (no randomness, no clock reads)", () => {
    expect(buildDailyNotifications(settings, [], saturday)).toEqual(buildDailyNotifications(settings, [], saturday));
  });
});

describe("stale notifications are skipped, not sent", () => {
  const now = new Date("2026-09-26T12:00:00Z");
  const row = (fire_at: string) => ({ id: fire_at, fire_at });

  it("more than 2 hours late is stale", () => {
    const { fresh, stale } = partitionStale(
      [row("2026-09-26T09:59:59Z"), row("2026-09-26T10:00:00Z"), row("2026-09-26T11:59:00Z"), row("2026-09-26T06:00:00Z")],
      now,
    );
    expect(stale.map((r) => r.id)).toEqual(["2026-09-26T09:59:59Z", "2026-09-26T06:00:00Z"]);
    expect(fresh.map((r) => r.id)).toEqual(["2026-09-26T10:00:00Z", "2026-09-26T11:59:00Z"]);
  });

  it("nothing is lost: every row ends up in exactly one bucket", () => {
    const rows = Array.from({ length: 10 }, (_, i) => row(new Date(now.getTime() - i * 30 * 60_000).toISOString()));
    const { fresh, stale } = partitionStale(rows, now);
    expect(fresh.length + stale.length).toBe(rows.length);
  });
});

describe("plan and timer notifications", () => {
  const plan = {
    id: "p1",
    user_id: USER,
    trigger_at: "2026-09-29T04:30:00Z", // 07:30 Istanbul
    trigger_place: "at my desk",
    action: "open the draft and write the intro.",
  };

  it("reads as an if-then sentence in local time", () => {
    expect(planSentence(plan, "Europe/Istanbul")).toBe("If 07:30 at my desk, then I open the draft and write the intro.");
    expect(planSentence({ ...plan, trigger_place: null }, "Europe/Istanbul")).toBe(
      "If 07:30, then I open the draft and write the intro.",
    );
  });

  it("fires at the plan's instant, keyed by the plan id", () => {
    const n = planNotification(plan, "Europe/Istanbul");
    expect(n.fire_at).toBe("2026-09-29T04:30:00.000Z");
    expect(n.dedupe_key).toBe(dedupeKey.plan("p1"));
    expect(n.url).toBe("/plans/p1");
  });

  it("the morning message is the first plan, or a nudge", () => {
    expect(morningBody(plan, "Europe/Istanbul")).toContain("If 07:30");
    expect(morningBody(null, "Europe/Istanbul")).toBe("No plan for today. Take 2 minutes to write one.");
  });

  it("a timer fires 10 minutes after it starts, and 'another 10' is a new notification", () => {
    const start = new Date("2026-09-26T10:00:00Z");
    const first = timerNotification(USER, "stuck-1", start);
    const again = timerNotification(USER, "stuck-1", new Date(start.getTime() + 10 * 60_000));
    expect(first.fire_at).toBe("2026-09-26T10:10:00.000Z");
    expect(first.dedupe_key).not.toBe(again.dedupe_key);
  });
});

describe("last-second checks before sending", () => {
  const tz = { timezone: "Europe/Istanbul", review_dow: 0 };
  const row = (kind: string, fire_at: string, dedupe_key: string) => ({ kind, fire_at, dedupe_key });

  it("a plan marked done before its time isn't sent", () => {
    const r = row("plan", "2026-09-26T05:00:00Z", "plan:p1");
    expect(skipReason(r, { planDone: true })).toBe("skipped: plan already done");
    expect(skipReason(r, { planDone: false })).toBeNull();
  });

  it("a review reminder is skipped if the review day was changed after it was created", () => {
    const r = row("review", "2026-09-27T15:00:00Z", "review:2026-09-27"); // Sunday 18:00 in Istanbul
    expect(skipReason(r, { settings: tz })).toBeNull();
    expect(skipReason(r, { settings: { ...tz, review_dow: 6 } })).toBe("skipped: review day changed");
  });

  it("a 10-minute timer is skipped once its session was stopped (or its plan finished)", () => {
    const r = row("stuck_timer", "2026-09-26T10:10:00Z", "stuck_timer:s1:2026-09-26T10:00:00.000Z");
    expect(skipReason(r, { timerClosed: true })).toBe("skipped: timer stopped");
    expect(skipReason(r, { timerClosed: false })).toBeNull();
  });

  it("a gate reminder is skipped once the gate was decided (continue moved the date, kill retired it)", () => {
    const r = row("gate_due", "2026-10-05T06:00:00Z", "gate_due:bet:2026-10-05");
    const bet = { runs_bets: true, status: "live" as const, cycle_ends_on: "2026-10-05", review_on: null };
    expect(skipReason(r, { item: bet })).toBeNull();
    expect(skipReason(r, { item: { ...bet, cycle_ends_on: "2026-11-16" } })).toBe("skipped: gate already decided");
    expect(skipReason(r, { item: null })).toBe("skipped: gate already decided");
  });

  it("a parked-item reminder is skipped once the item was handled that morning", () => {
    const r = row("park_review", "2026-10-05T06:00:00Z", "park_review:idea:2026-10-05");
    const idea = { runs_bets: false, status: "parked" as const, cycle_ends_on: null, review_on: "2026-10-05" };
    expect(skipReason(r, { item: idea })).toBeNull();
    expect(skipReason(r, { item: { ...idea, review_on: "2026-11-05" } })).toBe("skipped: parked item already handled");
    expect(skipReason(r, { item: { ...idea, status: "live" } })).toBe("skipped: parked item already handled");
  });

  it("a gate reminder only goes out for a track that still runs bets", () => {
    const r = row("gate_due", "2026-10-05T06:00:00Z", "gate_due:bet:2026-10-05");
    const bet = { runs_bets: false, status: "live" as const, cycle_ends_on: "2026-10-05", review_on: null };
    expect(skipReason(r, { item: bet })).toBe("skipped: gate already decided");
  });

  it("a block timer is skipped once the block was finished or stopped (v2 §3.3)", () => {
    const r = row("block_timer", "2026-09-26T10:50:00Z", "block_timer:b1");
    expect(skipReason(r, { blockEnded: true })).toBe("skipped: block already finished");
    expect(skipReason(r, { blockEnded: false })).toBeNull();
  });

  it("morning and evening prompts are always sent", () => {
    expect(skipReason(row("morning", "2026-09-26T06:00:00Z", "morning:2026-09-26"), { settings: tz, planDone: true })).toBeNull();
  });

  it("reads ids and dates back out of dedupe keys", () => {
    expect(planIdFromKey(dedupeKey.plan("abc"))).toBe("abc");
    expect(planIdFromKey("morning:2026-09-26")).toBeNull();
    // The timer key's timestamp has colons of its own; the source id is still segment 1.
    expect(timerSourceFromKey(dedupeKey.timer("11111111-2222-3333-4444-555555555555", "2026-09-26T10:00:00.000Z"))).toBe(
      "11111111-2222-3333-4444-555555555555",
    );
    expect(itemRefFromKey(dedupeKey.gateDue("bet", "2026-10-05"))).toEqual({ itemId: "bet", date: "2026-10-05" });
    expect(dateFromKey("morning:2026-09-26")).toBe("2026-09-26");
    expect(dateFromKey(dedupeKey.parkReview("idea", "2026-10-05"))).toBe("2026-10-05");
  });
});

describe("block timers (v2 §3.3, §4.5)", () => {
  it("a block fires once, at started_at + planned_minutes, and opens the block", () => {
    const started = new Date("2026-09-26T07:00:00Z");
    const n = blockTimerNotification(USER, "b1", started, 50);
    expect(n.kind).toBe("block_timer");
    expect(n.fire_at).toBe("2026-09-26T07:50:00.000Z");
    expect(n.dedupe_key).toBe("block_timer:b1");
    expect(n.url).toBe("/blocks/b1");
    expect(`${n.title}. ${n.body}`).toBe("Block done. Log what moved?");
    expect(blockIdFromKey(n.dedupe_key)).toBe("b1");
  });

  it("a 1-minute test block fires a minute later", () => {
    const n = blockTimerNotification(USER, "b2", new Date("2026-09-26T07:00:00Z"), 1);
    expect(n.fire_at).toBe("2026-09-26T07:01:00.000Z");
  });
});
