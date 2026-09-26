/**
 * Checking the review copilot's draft in code (v2 §8.2). Pure; tested in
 * tests/review.test.ts.
 *   - a pattern must cite stat keys that exist, and every number in it must be
 *     the value of a stat it cites (otherwise it's dropped);
 *   - numbers in the summary, ramp note and partner email must come from the
 *     stats or the texts the model was given (otherwise the draft is rejected);
 *   - word limits; plan challenges must point at next week's real plans;
 *   - with fewer than 10 days of data, no patterns at all.
 */
import { wordCount } from "@/lib/coach/checks";
import type { ReviewOutput } from "@/lib/ai/prompts/review";
import type { WeekStats } from "./stats";

export const MIN_DATA_DAYS_FOR_PATTERNS = 10;
export const SUFFICIENCY_MESSAGE = "Patterns start after about two weeks of use. Here are this week's numbers.";

/** "12", "3.5", "40%" -> ["12", "3.5", "40"]; "07:30" -> ["07", "30"] -> numbers compared as values. */
export function numbersIn(text: string): number[] {
  return [...text.matchAll(/\d+(?:[.,]\d+)?/g)].map((m) => Number(m[0].replace(",", ".")));
}

export function patternsAllowed(stats: WeekStats): boolean {
  return stats.data_days >= MIN_DATA_DAYS_FOR_PATTERNS;
}

export type CheckedDraft = ReviewOutput & { dropped_patterns: number };

/**
 * Validate, keeping what's safe. Returns a reason to reject the whole draft
 * (the client retries once, then falls back), or the cleaned draft.
 */
export function checkReviewDraft(
  out: ReviewOutput,
  stats: WeekStats,
  context: { texts: string[]; planIds: string[] },
): { ok: true; draft: CheckedDraft } | { ok: false; reason: string } {
  const limits: [string, string, number][] = [
    ["summary", out.summary, 80],
    ["ramp_note", out.ramp_note, 25],
    ["partner_email", out.partner_email, 150],
  ];
  for (const [name, text, max] of limits) {
    if (!text.trim()) return { ok: false, reason: `${name} is empty` };
    if (wordCount(text) > max) return { ok: false, reason: `${name} is over ${max} words` };
    if (text.includes("!")) return { ok: false, reason: `${name} has an exclamation mark` };
  }

  // Numbers the texts may use: any stat value, or a number in what the model was given.
  const allowed = new Set<number>([...Object.values(stats.keys), ...context.texts.flatMap(numbersIn)]);
  for (const [name, text] of limits) {
    const stray = numbersIn(text).find((n) => !allowed.has(n));
    if (stray !== undefined) return { ok: false, reason: `${name} mentions ${stray}, which isn't in the facts` };
  }

  let dropped = 0;
  const patterns = patternsAllowed(stats)
    ? out.patterns.filter((p) => {
        const cited = p.stat_keys.filter((k) => k in stats.keys);
        const values = new Set(cited.map((k) => stats.keys[k]!));
        const keep =
          cited.length > 0 &&
          cited.length === p.stat_keys.length &&
          wordCount(p.text) <= 30 &&
          numbersIn(p.text).every((n) => values.has(n));
        if (!keep) dropped++;
        return keep;
      })
    : [];
  if (!patternsAllowed(stats)) dropped += out.patterns.length;

  const plan_challenges = out.plan_challenges.filter(
    (c) =>
      context.planIds.includes(c.plan_ref) &&
      c.issue.trim() &&
      c.suggestion.trim() &&
      !`${c.issue} ${c.suggestion}`.includes("!") &&
      numbersIn(`${c.issue} ${c.suggestion}`).every((n) => allowed.has(n)),
  );
  return { ok: true, draft: { ...out, patterns, plan_challenges, dropped_patterns: dropped } };
}

/**
 * Which partner email goes out: the owner's edited copilot draft when the
 * review was completed with one, otherwise the v1 template (v2 §8.3).
 */
export function choosePartnerEmailBody(template: string, review: { completed: boolean; editedEmail: string | null | undefined }): string {
  const edited = review.editedEmail?.trim();
  if (review.completed && edited) return `${edited}\n\nSent automatically by Shipped at the end of each week.`;
  return template;
}
