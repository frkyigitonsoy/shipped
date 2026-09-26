/**
 * The facts behind an AI-written notification (v2 §9.3). Pure: raw rows in,
 * a small JSON-able object out. Every number the model may use is in here
 * (principle 3); tested in tests/notify.test.ts.
 */
import { rampFor } from "@/lib/ramp";

export type Lead = { type: "first_step" | "plan" | "bet_step" | "none"; text: string | null };

export type MorningFacts = {
  kind: "morning";
  weekday: string;
  first_step: string | null;
  plans_today: { time: string; action: string }[];
  ramp: { level: number; floor: number; target: number };
  live_items: { title: string; track: string; next_step: string | null; runs_bets: boolean }[];
  gate_due_today: string[];
  park_review_today: string[];
  lead: Lead;
};

export type PlanFacts = {
  kind: "plan";
  time: string;
  place: string | null;
  action: string;
  item: { title: string; why: string | null } | null;
  step: string | null;
  stuck_on_item_last_7_days: boolean;
  next_plan_today: { time: string; action: string } | null;
};

export type EveningMode = "skip" | "ask_first_step" | "ask_three_lines" | "quiet";

export type EveningFacts = {
  kind: "evening";
  blocks_completed_today: number;
  floor: number;
  steps_done_today: string[];
  plans_done_today: string[];
  plans_not_done_today: string[];
  log_written_today: boolean;
  log_has_first_step: boolean;
  mode: EveningMode;
};

export type NotifyFacts = MorningFacts | PlanFacts | EveningFacts;

/** Lead with, in order: last night's first step, the earliest plan, the next step of the first bet. */
export function morningLead(f: Pick<MorningFacts, "first_step" | "plans_today" | "live_items">): Lead {
  if (f.first_step?.trim()) return { type: "first_step", text: f.first_step.trim() };
  if (f.plans_today.length > 0) return { type: "plan", text: `${f.plans_today[0]!.time} ${f.plans_today[0]!.action}` };
  const bet = f.live_items.find((i) => i.runs_bets && i.next_step);
  if (bet) return { type: "bet_step", text: bet.next_step };
  return { type: "none", text: null };
}

export function morningFacts(input: {
  weekday: string;
  /** The most recent log entry written in the last 36 hours, if any. */
  recentLog: { first_step: string | null } | null;
  plansToday: { time: string; action: string; done: boolean }[];
  rampLevel: number;
  liveItems: { title: string; track: string; next_step: string | null; runs_bets: boolean }[];
  gateDueToday: string[];
  parkReviewToday: string[];
}): MorningFacts {
  const { level, floor, target } = rampFor(input.rampLevel);
  const plans_today = input.plansToday
    .filter((p) => !p.done)
    .sort((a, b) => a.time.localeCompare(b.time))
    .slice(0, 3)
    .map(({ time, action }) => ({ time, action }));
  const base = {
    first_step: input.recentLog?.first_step?.trim() || null,
    plans_today,
    live_items: input.liveItems.slice(0, 4),
  };
  return {
    kind: "morning",
    weekday: input.weekday,
    ...base,
    ramp: { level, floor, target },
    gate_due_today: input.gateDueToday,
    park_review_today: input.parkReviewToday,
    lead: morningLead(base),
  };
}

export function eveningMode(f: Omit<EveningFacts, "kind" | "mode">): EveningMode {
  if (f.log_written_today) return f.log_has_first_step ? "skip" : "ask_first_step";
  const moved = f.blocks_completed_today > 0 || f.steps_done_today.length > 0 || f.plans_done_today.length > 0;
  return moved ? "ask_three_lines" : "quiet";
}

export function eveningFacts(input: Omit<EveningFacts, "kind" | "mode">): EveningFacts {
  const f = { ...input, steps_done_today: input.steps_done_today.slice(0, 3) };
  return { kind: "evening", ...f, mode: eveningMode(f) };
}

/** The language to write in: the setting, or the owner's most recent own words (auto). */
export function notificationLanguage(setting: string, ownWords: (string | null | undefined)[]): "en" | "tr" {
  if (setting === "en" || setting === "tr") return setting;
  const text = ownWords.find((w) => w && w.trim()) ?? "";
  if (/[çğıöşüÇĞİÖŞÜ]/.test(text)) return "tr";
  if (/\b(ve|bir|için|ile|yarın|bugün|sonra|çok|ama|şu|bu)\b/i.test(text)) return "tr";
  return "en";
}

/** The owner's own words in the facts, most recent first, for the language rule. */
export function ownWords(f: NotifyFacts): string[] {
  switch (f.kind) {
    case "morning":
      return [f.first_step ?? "", ...f.plans_today.map((p) => p.action), ...f.live_items.map((i) => i.next_step ?? i.title)];
    case "plan":
      return [f.action, f.step ?? "", f.item?.title ?? ""];
    case "evening":
      return [...f.steps_done_today, ...f.plans_done_today, ...f.plans_not_done_today];
  }
}
