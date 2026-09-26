// v2 §8.4: the review copilot. Stats are deterministic; the model's draft is
// checked in code so no number is invented.
import { describe, expect, it } from "vitest";
import { checkReviewDraft, choosePartnerEmailBody, numbersIn, patternsAllowed } from "../lib/review/copilot";
import { bucketOf, computeWeekStats, type StatsInput } from "../lib/review/stats";

const TZ = "Europe/Istanbul";
const WEEK = "2026-09-21"; // Monday
const BUILD = "track-build";
const CASH = "track-cash";
// Istanbul is UTC+3: 06:00Z = 09:00 local, 10:00Z = 13:00 local, 16:00Z = 19:00 local.
const at = (date: string, utcTime: string) => `${date}T${utcTime}:00Z`;

const fixture: StatsInput = {
  tz: TZ,
  weekStart: WEEK,
  rampLevel: 1,
  today: "2026-09-27",
  tracks: [
    { id: CASH, name: "Cash" },
    { id: BUILD, name: "Build" },
  ],
  blocks: [
    // Mon 2, Tue 3, Wed 1, Thu 2, Fri 2 completed; one stopped early; one on Saturday.
    ...["2026-09-21", "2026-09-21", "2026-09-22", "2026-09-22", "2026-09-22", "2026-09-23", "2026-09-24", "2026-09-24", "2026-09-25", "2026-09-25", "2026-09-26"].map(
      (d) => ({ started_at: at(d, "06:00"), completed: true }),
    ),
    { started_at: at("2026-09-23", "10:00"), completed: false },
  ],
  stepsDone: [{ done_at: at("2026-09-22", "07:00") }, { done_at: at("2026-09-24", "07:00") }, { done_at: at("2026-09-30", "07:00") }],
  logEntries: [{ entry_date: "2026-09-21" }, { entry_date: "2026-09-23" }, { entry_date: "2026-09-25" }, { entry_date: "2026-09-28" }],
  plans: [
    { created_at: at("2026-09-20", "18:00"), trigger_at: at("2026-09-21", "06:00"), done_at: at("2026-09-21", "07:00") }, // morning, done
    { created_at: at("2026-09-21", "18:00"), trigger_at: at("2026-09-22", "06:00"), done_at: null }, // morning
    { created_at: at("2026-09-22", "18:00"), trigger_at: at("2026-09-23", "10:00"), done_at: at("2026-09-23", "11:00") }, // afternoon, done
    { created_at: at("2026-09-23", "18:00"), trigger_at: at("2026-09-24", "16:00"), done_at: null }, // evening
  ],
  stuck: [
    { started_at: at("2026-09-22", "06:30"), feeling: "fear", track_id: BUILD, finished: true, chosen_option: 0 },
    { started_at: at("2026-09-24", "15:00"), feeling: "fear", track_id: BUILD, finished: false, chosen_option: 1 },
    { started_at: at("2026-09-25", "10:00"), feeling: "overwhelm", track_id: CASH, finished: null, chosen_option: null },
  ],
  items: [
    { created_at: at("2026-09-22", "08:00"), updated_at: at("2026-09-22", "08:00"), status: "live", runs_bets: true, cycle_ends_on: "2026-09-26" },
    { created_at: at("2026-08-01", "08:00"), updated_at: at("2026-09-24", "08:00"), status: "parked", runs_bets: false, cycle_ends_on: null },
  ],
  activityDates: ["2026-09-10", "2026-09-21", "2026-09-22", "2026-09-22", "2026-09-23", "2026-09-24", "2026-09-25"],
  firstLogDate: "2026-09-21",
};

describe("week stats on a fixture week (v2 §8.1)", () => {
  const stats = computeWeekStats(fixture);

  it("counts blocks per day and weekdays at the floor", () => {
    expect(stats.days.map((d) => d.completed)).toEqual([2, 3, 1, 2, 2, 1, 0]);
    expect(stats.keys["blocks.completed.total"]).toBe(11);
    expect(stats.keys["blocks.floor_hit_weekdays"]).toBe(4);
    expect(stats.keys["ramp.level_up_eligible"]).toBe(1);
    expect(stats.ramp.nextLevel).toBe(2);
  });

  it("counts steps, log entries and plans inside the week only", () => {
    expect(stats.keys["steps.completed"]).toBe(2);
    expect(stats.keys["log.entries"]).toBe(3);
    expect(stats.keys["plans.created"]).toBe(3);
    expect(stats.keys["plans.scheduled"]).toBe(4);
    expect(stats.keys["plans.completed"]).toBe(2);
  });

  it("plan completion by time bucket", () => {
    expect(bucketOf("11:59")).toBe("morning");
    expect(bucketOf("12:00")).toBe("afternoon");
    expect(bucketOf("17:00")).toBe("evening");
    expect(stats.keys["plans.completion.morning"]).toBe(50);
    expect(stats.keys["plans.completion.afternoon"]).toBe(100);
    expect(stats.keys["plans.completion.evening"]).toBe(0);
  });

  it("stuck moments by feeling, track and time, and the share finished after an option", () => {
    expect(stats.keys["stuck.total"]).toBe(3);
    expect(stats.keys["stuck.feeling.fear"]).toBe(2);
    expect(stats.keys[`stuck.track.${BUILD}`]).toBe(2);
    expect(stats.keys["stuck.bucket.morning"]).toBe(1);
    expect(stats.keys["stuck.bucket.evening"]).toBe(1);
    expect(stats.keys["stuck.finished_after_option"]).toBe(50);
  });

  it("items and gates, and days of data since the first log entry", () => {
    expect(stats.keys["items.created"]).toBe(1);
    expect(stats.keys["items.parked"]).toBe(1);
    expect(stats.keys["gates.due"]).toBe(1);
    expect(stats.data_days).toBe(5); // 21–25 Sep; the 10th is before the first log entry
  });
});

describe("the copilot draft is checked in code (v2 §8.2)", () => {
  const rich = computeWeekStats({ ...fixture, activityDates: Array.from({ length: 12 }, (_, i) => `2026-09-${String(10 + i).padStart(2, "0")}`), firstLogDate: "2026-09-10" });
  const base = {
    summary: "Three log entries and eleven completed blocks. The offer draft moved.",
    patterns: [] as { text: string; stat_keys: string[] }[],
    plan_challenges: [],
    ramp_note: "The floor held on most weekdays; level 2 is open if you want it.",
    partner_email: "This week: 3 log entries, 11 blocks. The offer draft moved forward.",
  };
  const ctx = { texts: ["Drafted the offer"], planIds: ["p1"] };

  it("keeps a pattern whose numbers come from the stats it cites", () => {
    const out = { ...base, patterns: [{ text: "Morning plans got done 50% of the time, afternoon ones 100%.", stat_keys: ["plans.completion.morning", "plans.completion.afternoon"] }] };
    const r = checkReviewDraft(out, rich, ctx);
    expect(r.ok && r.draft.patterns).toHaveLength(1);
  });

  it("drops a pattern with a fabricated number, or an unknown stat key", () => {
    const out = {
      ...base,
      patterns: [
        { text: "Morning plans got done 70% of the time.", stat_keys: ["plans.completion.morning"] },
        { text: "Fear came up 2 times.", stat_keys: ["stuck.mood.fear"] },
      ],
    };
    const r = checkReviewDraft(out, rich, ctx);
    expect(r.ok && r.draft.patterns).toEqual([]);
    expect(r.ok && r.draft.dropped_patterns).toBe(2);
  });

  it("rejects a summary or email with a number that isn't in the facts", () => {
    expect(checkReviewDraft({ ...base, partner_email: "This week: 14 blocks." }, rich, ctx)).toMatchObject({ ok: false });
    expect(checkReviewDraft({ ...base, summary: "You did great!" }, rich, ctx)).toMatchObject({ ok: false });
  });

  it("with fewer than 10 days of data, no patterns are asked for or kept", () => {
    const thin = computeWeekStats(fixture);
    expect(thin.data_days).toBeLessThan(10);
    expect(patternsAllowed(thin)).toBe(false);
    const out = { ...base, patterns: [{ text: "Fear came up 2 times.", stat_keys: ["stuck.feeling.fear"] }] };
    const r = checkReviewDraft(out, thin, ctx);
    expect(r.ok && r.draft.patterns).toEqual([]);
  });

  it("finds numbers the way the check reads them", () => {
    expect(numbersIn("3 of 5, 40%, 2,5 hours, 07:30")).toEqual([3, 5, 40, 2.5, 7, 30]);
  });
});

describe("the Sunday email (v2 §8.3)", () => {
  const template = "Weekly review: done.\n\nShipped this week: 3";
  it("uses the edited draft when the review was completed with one", () => {
    const body = choosePartnerEmailBody(template, { completed: true, editedEmail: "Offer drafted, 3 log entries." });
    expect(body).toContain("Offer drafted, 3 log entries.");
    expect(body).not.toContain("Shipped this week");
  });
  it("falls back to the v1 template otherwise", () => {
    expect(choosePartnerEmailBody(template, { completed: false, editedEmail: "Offer drafted." })).toBe(template);
    expect(choosePartnerEmailBody(template, { completed: true, editedEmail: "  " })).toBe(template);
    expect(choosePartnerEmailBody(template, { completed: true, editedEmail: null })).toBe(template);
  });
});
