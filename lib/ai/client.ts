/**
 * The one way Shipped calls a language model (v2 §5, ADR 0017).
 *
 * Every call:
 *   1. is skipped when there's no key ("AI is off (no key)") or today's spend
 *      has reached MAX_AI_USD_PER_DAY: the feature falls back to v1;
 *   2. gets a timeout (8 s notifications, 15 s other FAST calls, 45 s SMART);
 *   3. asks for JSON matching a zod schema (structured outputs) and validates
 *      it again in code, plus any feature-specific check;
 *   4. retries once on invalid output, with the validation error appended
 *      (notifications don't retry: the template goes out instead);
 *   5. writes an ai_calls row with tokens, cost, latency and ok/error.
 *
 * It never throws: callers get { ok: false, reason } and degrade to v1.
 */
import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { z } from "zod";
import type { Database } from "@/lib/supabase/database.types";
import { dayBounds, localDate } from "@/lib/time";
import { MODEL_LIST_URLS, claudeUsd, type ClaudeModel } from "./models";

export type AiFeature = "capture_parse" | "stt" | "stuck" | "breakdown" | "proceed" | "plan_check" | "review" | "notify";

/** Who the call is for, and a database client that may write their ai_calls rows. */
export type AiContext = { db: SupabaseClient<Database>; userId: string; tz: string; now?: Date };

export type AiFailure = { ok: false; reason: "off" | "budget" | "error" | "invalid"; message: string };
export type AiResult<T> = { ok: true; data: T; usd: number } | AiFailure;

export const AI_OFF = "AI is off (no key).";
export const AI_BUDGET = "Today's AI budget is used up; back to the manual way until tomorrow.";
export const DEFAULT_MAX_USD_PER_DAY = 1;

export const TIMEOUTS = { notify: 8_000, fast: 15_000, smart: 45_000 } as const;

export function anthropicKey(): string | null {
  const key = process.env.ANTHROPIC_API_KEY?.trim();
  return key ? key : null;
}

export function maxUsdPerDay(): number {
  const raw = Number(process.env.MAX_AI_USD_PER_DAY);
  return Number.isFinite(raw) && raw >= 0 ? raw : DEFAULT_MAX_USD_PER_DAY;
}

/** Sum of today's AI + speech-to-text spend (the user's local day). */
export async function spentToday(ctx: AiContext): Promise<number> {
  const { start, end } = dayBounds(localDate(ctx.now ?? new Date(), ctx.tz), ctx.tz);
  const { data, error } = await ctx.db
    .from("ai_calls")
    .select("usd")
    .eq("user_id", ctx.userId)
    .gte("created_at", start)
    .lt("created_at", end);
  if (error) throw new Error(`ai budget: ${error.message}`);
  return (data ?? []).reduce((sum, r) => sum + Number(r.usd), 0);
}

/** Checks the daily ceiling. A database error counts as "over": never spend blind. */
export async function budgetLeft(ctx: AiContext): Promise<boolean> {
  try {
    return (await spentToday(ctx)) < maxUsdPerDay();
  } catch (err) {
    console.error("[ai] budget check failed:", err);
    return false;
  }
}

export type CallLog = {
  feature: AiFeature;
  model: string;
  ok: boolean;
  usd?: number;
  input_tokens?: number | null;
  output_tokens?: number | null;
  audio_seconds?: number | null;
  latency_ms?: number | null;
  error?: string | null;
};

export async function logCall(ctx: AiContext, row: CallLog): Promise<void> {
  const { error } = await ctx.db.from("ai_calls").insert({
    user_id: ctx.userId,
    feature: row.feature,
    model: row.model,
    ok: row.ok,
    usd: Math.max(0, Number((row.usd ?? 0).toFixed(5))),
    input_tokens: row.input_tokens ?? null,
    output_tokens: row.output_tokens ?? null,
    audio_seconds: row.audio_seconds ?? null,
    latency_ms: row.latency_ms ?? null,
    error: row.error ? row.error.slice(0, 500) : null,
  });
  if (error) console.error("[ai] couldn't log the call:", error.message);
}

export type ClaudeCall<T> = {
  feature: AiFeature;
  model: ClaudeModel;
  system: string;
  /** The user turn: usually JSON facts plus the owner's words. */
  prompt: string;
  schema: z.ZodType<T>;
  timeoutMs: number;
  maxTokens?: number;
  /** Ignored for models that reject temperature (Sonnet 5). */
  temperature?: number;
  /** Retry once on invalid output (with the error appended). Off for notifications. */
  retryInvalid?: boolean;
  /** Feature-specific checks beyond the schema; return a reason to reject, or null. */
  validate?: (data: T) => string | null;
  /**
   * Epoch ms by which the call must be over (the request's own time limit).
   * Attempts are shortened to fit, and the retry is skipped if it can't.
   */
  deadlineAt?: number;
};

let client: Anthropic | null = null;
function anthropic(key: string): Anthropic {
  // Created lazily: the constructor would throw at build time without a key.
  client ??= new Anthropic({ apiKey: key, maxRetries: 0 });
  return client;
}

export async function callClaude<T>(ctx: AiContext, call: ClaudeCall<T>): Promise<AiResult<T>> {
  const key = anthropicKey();
  if (!key) return { ok: false, reason: "off", message: AI_OFF };
  if (!(await budgetLeft(ctx))) {
    await logCall(ctx, { feature: call.feature, model: call.model.id, ok: false, error: "budget reached" });
    return { ok: false, reason: "budget", message: AI_BUDGET };
  }

  // The SDK turns the zod schema into JSON schema (dropping length limits the
  // API can't express); we re-check everything with zod ourselves below.
  const format = { type: "json_schema" as const, schema: zodOutputFormat(call.schema).schema };
  const messages: Anthropic.MessageParam[] = [{ role: "user", content: call.prompt }];
  const attempts = call.retryInvalid === false ? 1 : 2;
  let totalUsd = 0;
  let lastProblem = "no answer";

  for (let attempt = 1; attempt <= attempts; attempt++) {
    const started = Date.now();
    const timeout = call.deadlineAt ? Math.min(call.timeoutMs, call.deadlineAt - started - 1_000) : call.timeoutMs;
    if (timeout < 3_000) {
      // No time left for a useful attempt inside the request's limit: fall back now.
      if (attempt === 1) await logCall(ctx, { feature: call.feature, model: call.model.id, ok: false, error: "no time left" });
      return { ok: false, reason: attempt === 1 ? "error" : "invalid", message: attempt === 1 ? "timeout" : lastProblem };
    }
    try {
      const response = await anthropic(key).messages.create(
        {
          model: call.model.id,
          max_tokens: call.maxTokens ?? 2_000,
          system: call.system,
          messages,
          // Sonnet 5 thinks adaptively by default; "medium" keeps it inside the 45 s budget.
          output_config: call.model.acceptsEffort ? { format, effort: "medium" } : { format },
          ...(call.model.acceptsTemperature && call.temperature !== undefined ? { temperature: call.temperature } : {}),
        },
        { timeout },
      );
      const usd = claudeUsd(call.model, response.usage);
      totalUsd += usd;
      const text = response.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
      const problem = checkOutput(text, call, response.stop_reason);
      await logCall(ctx, {
        feature: call.feature,
        model: call.model.id,
        ok: problem.ok,
        usd,
        input_tokens: response.usage.input_tokens,
        output_tokens: response.usage.output_tokens,
        latency_ms: Date.now() - started,
        error: problem.ok ? null : `invalid: ${problem.message}`,
      });
      if (problem.ok) return { ok: true, data: problem.data, usd: totalUsd };
      lastProblem = problem.message;
      // Show the model its own answer and what was wrong with it, once.
      messages.push({ role: "assistant", content: text || "(empty)" });
      messages.push({ role: "user", content: `That output was rejected: ${problem.message}\nReturn corrected JSON only.` });
    } catch (err) {
      const message = describeError(err, call.model.id);
      await logCall(ctx, { feature: call.feature, model: call.model.id, ok: false, latency_ms: Date.now() - started, error: message });
      return { ok: false, reason: "error", message };
    }
  }
  return { ok: false, reason: "invalid", message: lastProblem };
}

function checkOutput<T>(text: string, call: ClaudeCall<T>, stopReason: string | null): { ok: true; data: T } | { ok: false; message: string } {
  if (stopReason === "refusal") return { ok: false, message: "the model declined" };
  if (stopReason === "max_tokens") return { ok: false, message: "the answer was cut off (max_tokens)" };
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { ok: false, message: "not valid JSON" };
  }
  const parsed = call.schema.safeParse(json);
  if (!parsed.success) {
    const issues = parsed.error.issues.slice(0, 5).map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`);
    return { ok: false, message: issues.join("; ") };
  }
  const extra = call.validate?.(parsed.data);
  if (extra) return { ok: false, message: extra };
  return { ok: true, data: parsed.data };
}

function describeError(err: unknown, modelId: string): string {
  if (err instanceof Anthropic.NotFoundError) {
    // A retired or mistyped model ID: say so loudly, with where to look.
    const message = `Model "${modelId}" was rejected (404). Check ${MODEL_LIST_URLS.anthropic} and update lib/ai/models.ts.`;
    console.error(`[ai] ${message}`);
    return message;
  }
  if (err instanceof Anthropic.APIConnectionTimeoutError) return "timeout";
  if (err instanceof Anthropic.AuthenticationError) return "the Anthropic key was refused (401)";
  if (err instanceof Anthropic.RateLimitError) return "rate limited (429)";
  if (err instanceof Anthropic.BadRequestError) {
    console.error("[ai] bad request:", err.message);
    return `bad request: ${err.message}`.slice(0, 300);
  }
  if (err instanceof Anthropic.APIError) return `API error ${err.status ?? ""}: ${err.message}`.slice(0, 300);
  return err instanceof Error ? err.message.slice(0, 300) : String(err);
}
