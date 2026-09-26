/**
 * Checks on coaching output, in code (v2 §7). Pure; tested in tests/coach.test.ts.
 */
import { normaliseForQuote } from "@/lib/capture/validate";
import type { BreakdownOutput } from "@/lib/ai/prompts/breakdown";
import type { PlanCheckOutput } from "@/lib/ai/prompts/plancheck";
import type { ProceedOutput } from "@/lib/ai/prompts/proceed";
import type { StuckOutput } from "@/lib/ai/prompts/stuck";

export function wordCount(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

const hasBang = (t: string) => t.includes("!");

export function checkStuck(out: StuckOutput): string | null {
  if (out.distress) return null; // the distress screen shows no options
  if (wordCount(out.message) > 60) return "message is over 60 words";
  if (out.options.length !== 3) return "there must be exactly 3 options";
  if (out.options.some((o) => wordCount(o) > 15 || wordCount(o) < 2)) return "each option needs 2 to 15 words";
  if (hasBang(out.message) || out.options.some(hasBang)) return "no exclamation marks";
  return null;
}

export const MIN_SPLIT = 3;
export const MAX_SPLIT = 7;

/** 3–7 steps, each 2–12 words and 3–160 characters, none repeating an existing step. */
export function checkBreakdown(out: BreakdownOutput, existing: string[]): string | null {
  if (out.steps.length < MIN_SPLIT || out.steps.length > MAX_SPLIT) return `need ${MIN_SPLIT} to ${MAX_SPLIT} steps`;
  const seen = new Set(existing.map(normaliseForQuote));
  for (const step of out.steps) {
    const words = wordCount(step);
    if (words < 2 || words > 12) return `each step needs 2 to 12 words ("${step}")`;
    if (step.trim().length < 3 || step.trim().length > 160) return "each step needs 3 to 160 characters";
    const key = normaliseForQuote(step);
    if (seen.has(key)) return `"${step}" repeats a step`;
    seen.add(key);
  }
  return null;
}

export function checkProceed(out: ProceedOutput): string | null {
  const limits: [keyof ProceedOutput, number][] = [
    ["next_move", 30],
    ["cheapest_test", 40],
    ["question", 20],
    ["why", 40],
  ];
  for (const [key, max] of limits) {
    if (!out[key].trim()) return `${key} is empty`;
    if (wordCount(out[key]) > max) return `${key} is over ${max} words`;
  }
  if (Object.values(out).some(hasBang)) return "no exclamation marks";
  return null;
}

export function checkPlanCheck(out: PlanCheckOutput): string | null {
  if (out.ok) return null;
  if (!out.issue?.trim() || !out.suggestion?.trim()) return "a rejected plan needs an issue and a suggestion";
  if (wordCount(out.issue) > 15) return "issue is over 15 words";
  return null;
}

export type PlanAdvice = { ok: true } | { ok: false; issue: string; suggestion: string };

/** Only a clean "not ok" becomes advice; no answer at all means "fine, save it". */
export function adviceFrom(out: PlanCheckOutput | null): PlanAdvice {
  if (!out || out.ok || !out.issue || !out.suggestion) return { ok: true };
  return { ok: false, issue: out.issue.trim(), suggestion: out.suggestion.trim() };
}

// ---------------------------------------------------------------------------
// What each feature shows when the model can't help (principle 4), as pure
// functions so tests can check every path.
// ---------------------------------------------------------------------------

type Outcome<T> = { ok: true; data: T } | { ok: false; reason: "off" | "budget" | "error" | "invalid"; message: string };

export type StuckRoute = { kind: "coach"; message: string; options: string[] } | { kind: "distress" } | { kind: "fallback" };

/** The keyword pre-check wins; then the model's own distress flag; any failure is the v1 flow. */
export function stuckRoute(keywordDistress: boolean, result: Outcome<StuckOutput> | null): StuckRoute {
  if (keywordDistress) return { kind: "distress" };
  if (!result || !result.ok) return { kind: "fallback" };
  if (result.data.distress) return { kind: "distress" };
  return { kind: "coach", message: result.data.message.trim(), options: result.data.options.map((o) => o.trim()) };
}

export function splitOutcome(result: Outcome<BreakdownOutput>): { steps: string[] } | { fallback: string } {
  if (result.ok) return { steps: result.data.steps.map((s) => s.trim()) };
  return { fallback: result.reason === "off" || result.reason === "budget" ? result.message : "Couldn't split it this time. Add the steps by hand." };
}
