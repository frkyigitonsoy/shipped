// v2 §9.6: AI-written notifications. The model is mocked.
import { describe, expect, it, vi } from "vitest";
import { composeNotification, notificationText, rejectNotifyText } from "../lib/notify/compose";
import { eveningFacts, morningFacts, notificationLanguage, type NotifyFacts } from "../lib/notify/facts";
import { composeDueNotifications } from "../lib/notify/tick";

const morning = morningFacts({
  weekday: "Monday",
  recentLog: { first_step: "Open the offer draft and write the intro" },
  plansToday: [
    { time: "15:00", action: "post the football photo", done: false },
    { time: "10:00", action: "call the accountant about fees", done: false },
  ],
  rampLevel: 1,
  liveItems: [{ title: "Consulting offer", track: "Cash", next_step: "Draft the offer", runs_bets: false }],
  gateDueToday: [],
  parkReviewToday: [],
});

const okCall = (title: string, body: string) => vi.fn().mockResolvedValue({ ok: true, data: { title, body }, usd: 0.0001 });

describe("facts and what leads", () => {
  it("morning prefers last night's first step over today's plans", () => {
    expect(morning.lead).toEqual({ type: "first_step", text: "Open the offer draft and write the intro" });
    expect(morning.plans_today.map((p) => p.time)).toEqual(["10:00", "15:00"]);
  });

  it("without a first step, the earliest plan leads; then the next step of a bet", () => {
    const noStep = morningFacts({ ...baseMorningInput(), recentLog: null });
    expect(noStep.lead).toEqual({ type: "plan", text: "10:00 call the accountant about fees" });
    const betOnly = morningFacts({ ...baseMorningInput(), recentLog: null, plansToday: [] });
    expect(betOnly.lead).toEqual({ type: "bet_step", text: "Ship the landing page" });
  });

  it("language: the setting wins, otherwise the owner's own words", () => {
    expect(notificationLanguage("en", ["yarın sabah teklifi hazırla"])).toBe("en");
    expect(notificationLanguage("auto", ["yarın sabah teklifi hazırla"])).toBe("tr");
    expect(notificationLanguage("auto", ["draft the offer"])).toBe("en");
  });
});

describe("the evening rules", () => {
  const base = { blocks_completed_today: 2, floor: 2, steps_done_today: ["Draft the offer"], plans_done_today: [], plans_not_done_today: [] };

  it("log written with a first step -> skipped: no push, no model call", async () => {
    const call = vi.fn();
    const facts = eveningFacts({ ...base, log_written_today: true, log_has_first_step: true });
    expect(facts.mode).toBe("skip");
    expect(await composeNotification(facts, "auto", call)).toMatchObject({ status: "skipped" });
    expect(call).not.toHaveBeenCalled();
  });

  it("log written without a first step -> asks only for it", () => {
    expect(eveningFacts({ ...base, log_written_today: true, log_has_first_step: false }).mode).toBe("ask_first_step");
  });

  it("zero activity -> the neutral fixed line, without the model", async () => {
    const call = vi.fn();
    const quiet = eveningFacts({ blocks_completed_today: 0, floor: 2, steps_done_today: [], plans_done_today: [], plans_not_done_today: ["x"], log_written_today: false, log_has_first_step: false });
    expect(quiet.mode).toBe("quiet");
    const r = await composeNotification(quiet, "en", call);
    expect(r).toEqual({ status: "ok", title: "Shipped log", body: "Quiet day. One line about anything that moved?", usedModel: false });
    expect(call).not.toHaveBeenCalled();
  });
});

describe("AI text falls back to the template when it breaks a rule", () => {
  it("over-length", async () => {
    expect(await composeNotification(morning, "en", okCall("A title that is far too long for a phone notification", "Fine."))).toMatchObject({ status: "fallback", reason: "title too long" });
    expect(await composeNotification(morning, "en", okCall("Start", "x".repeat(171)))).toMatchObject({ status: "fallback", reason: "body too long" });
  });

  it("a number that isn't in the facts", async () => {
    const r = await composeNotification(morning, "en", okCall("Start with the offer draft", "Floor today: 3 blocks. Plans: 10:00 call the accountant."));
    expect(r).toMatchObject({ status: "fallback", reason: "number 3 isn't in the facts" });
  });

  it("an exclamation mark, emoji or guilt wording", () => {
    expect(rejectNotifyText({ title: "Go!", body: "Start now." }, morning)).toBe("exclamation mark");
    expect(rejectNotifyText({ title: "Start 🚀", body: "Start now." }, morning)).toBe("emoji");
    expect(rejectNotifyText({ title: "Start", body: "You missed yesterday's plan." }, morning)).toBe("guilt or streak wording");
  });

  it("good text passes, with numbers from the facts", async () => {
    const r = await composeNotification(morning, "en", okCall("Start with the offer draft", "You set this last night. Floor today: 2 blocks. Plans: 10:00 accountant, 15:00 football post."));
    expect(r).toMatchObject({ status: "ok", usedModel: true });
  });

  it("an AI failure (timeout, budget, off) -> template", async () => {
    const failing = vi.fn().mockResolvedValue({ ok: false, reason: "error", message: "timeout" });
    expect(await composeNotification(morning, "en", failing)).toEqual({ status: "fallback", reason: "timeout" });
  });
});

describe("sending never waits for AI", () => {
  const row = { kind: "morning", title: "Today's first step", body: "No plan for today.", url: "/", ai_title: null, ai_body: null };
  it("not composed yet, or composed as fallback -> the template goes out", () => {
    expect(notificationText({ ...row, ai_status: null })).toMatchObject({ send: true, title: "Today's first step", ai: false });
    expect(notificationText({ ...row, ai_status: "fallback" })).toMatchObject({ send: true, ai: false });
  });
  it("composed ok -> the AI text; the evening opens evening capture", () => {
    expect(notificationText({ ...row, ai_status: "ok", ai_title: "Start with the draft", ai_body: "You set it last night." })).toMatchObject({ send: true, title: "Start with the draft", ai: true });
    expect(notificationText({ ...row, kind: "evening", url: "/log", ai_status: "ok", ai_title: "t", ai_body: "b" })).toMatchObject({ url: "/capture?mode=evening" });
  });
  it("skipped rows send nothing", () => {
    expect(notificationText({ ...row, kind: "evening", ai_status: "skipped" })).toEqual({ send: false });
  });
});

describe("AI notifications switched off", () => {
  it("makes no AI calls and writes nothing", async () => {
    const writes: string[] = [];
    const db = {
      from: (table: string) => {
        const q: Record<string, unknown> = {};
        for (const m of ["select", "is", "in", "gte", "lte", "order", "eq"]) q[m] = () => q;
        q.limit = async () => ({ data: [{ id: "n1", user_id: "u1", kind: "morning", fire_at: "2026-09-28T06:00:00Z", dedupe_key: "morning:2026-09-28" }], error: null });
        q.update = () => {
          writes.push(`update ${table}`);
          return q;
        };
        q.insert = async () => {
          writes.push(`insert ${table}`);
          return { error: null };
        };
        return q;
      },
    };
    const users = new Map([["u1", { user_id: "u1", timezone: "Europe/Istanbul", ramp_level: 1, ai_notifications: false, notification_language: "auto" }]]);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const counts = await composeDueNotifications(db as any, users, new Date("2026-09-28T05:55:00Z"), Date.now());
    expect(counts).toEqual({ composed: 0, fallback: 0, skipped: 0 });
    expect(writes).toEqual([]);
  });
});

function baseMorningInput(): Parameters<typeof morningFacts>[0] {
  return {
    weekday: "Monday",
    recentLog: { first_step: null },
    plansToday: [
      { time: "15:00", action: "post the football photo", done: false },
      { time: "10:00", action: "call the accountant about fees", done: false },
    ],
    rampLevel: 1,
    liveItems: [
      { title: "Consulting offer", track: "Cash", next_step: null, runs_bets: false },
      { title: "Shipped", track: "Build", next_step: "Ship the landing page", runs_bets: true },
    ],
    gateDueToday: [],
    parkReviewToday: [],
  };
}

// Keep the type import used for readers of this file.
export type { NotifyFacts };
