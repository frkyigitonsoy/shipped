/**
 * AI notification text: rules and fallbacks (v2 §9.2). Pure except for the
 * model call, which is passed in; tested in tests/notify.test.ts.
 *
 *   - never delay: the text is composed ahead of time; at send time, no AI
 *     text means the template (see notificationText);
 *   - any digit must appear in the input facts;
 *   - title ≤ 40, body ≤ 170 characters; "!" or emoji or guilt words -> template;
 *   - any failure -> template, logged by the client as ok = false.
 */
import type { AiResult } from "@/lib/ai/client";
import type { NotifyOutput } from "@/lib/ai/prompts/notify";
import { numbersIn } from "@/lib/review/copilot";
import { notificationLanguage, ownWords, type NotifyFacts } from "./facts";

export const TITLE_MAX = 40;
export const BODY_MAX = 170;

const GUILT = /\b(missed|miss(ed)? out|streak|failed|failure|behind|should have|lazy|kaçırdın|kaçırdınız|seri|başarısız|geride kaldın|tembel)\b/i;
const EMOJI = /\p{Extended_Pictographic}/u;

/** Why an AI text can't be used, or null if it can. */
export function rejectNotifyText(out: NotifyOutput, facts: NotifyFacts): string | null {
  const title = out.title.trim();
  const body = out.body.trim();
  if (!title || !body) return "empty";
  if (title.length > TITLE_MAX) return "title too long";
  if (body.length > BODY_MAX) return "body too long";
  if (title.includes("!") || body.includes("!")) return "exclamation mark";
  if (EMOJI.test(title) || EMOJI.test(body)) return "emoji";
  if (GUILT.test(title) || GUILT.test(body)) return "guilt or streak wording";
  const allowed = new Set(numbersIn(JSON.stringify(facts)));
  const stray = numbersIn(`${title} ${body}`).find((n) => !allowed.has(n));
  if (stray !== undefined) return `number ${stray} isn't in the facts`;
  return null;
}

export type Composed =
  | { status: "ok"; title: string; body: string; usedModel: boolean }
  | { status: "fallback"; reason: string }
  | { status: "skipped"; reason: string };

const QUIET = {
  en: { title: "Shipped log", body: "Quiet day. One line about anything that moved?" },
  tr: { title: "Günlük", body: "Sakin bir gün. İlerleyen herhangi bir şey için tek satır?" },
};

export async function composeNotification(
  facts: NotifyFacts,
  languageSetting: string,
  call: (prompt: string) => Promise<AiResult<NotifyOutput>>,
): Promise<Composed> {
  const language = notificationLanguage(languageSetting, ownWords(facts));
  if (facts.kind === "evening" && facts.mode === "skip") return { status: "skipped", reason: "the log already has tomorrow's first step" };
  // Zero activity: the spec's fixed, neutral line. No model needed.
  if (facts.kind === "evening" && facts.mode === "quiet") return { status: "ok", ...QUIET[language], usedModel: false };

  const result = await call(JSON.stringify({ language, facts }));
  if (!result.ok) return { status: "fallback", reason: result.message };
  const problem = rejectNotifyText(result.data, facts);
  if (problem) return { status: "fallback", reason: problem };
  return { status: "ok", title: result.data.title.trim(), body: result.data.body.trim(), usedModel: true };
}

/**
 * What a claimed row actually says when it's sent: the AI text only if it was
 * composed in time and passed every check; otherwise the template. Rows marked
 * "skipped" send nothing.
 */
export function notificationText(row: {
  kind: string;
  title: string;
  body: string;
  url: string;
  ai_status: string | null;
  ai_title: string | null;
  ai_body: string | null;
}): { send: false } | { send: true; title: string; body: string; url: string; ai: boolean } {
  if (row.ai_status === "skipped") return { send: false };
  if (row.ai_status === "ok" && row.ai_title && row.ai_body) {
    const url = row.kind === "evening" ? "/capture?mode=evening" : row.url;
    return { send: true, title: row.ai_title, body: row.ai_body, url, ai: true };
  }
  return { send: true, title: row.title, body: row.body, url: row.url, ai: false };
}
