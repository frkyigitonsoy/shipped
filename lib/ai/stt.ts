/**
 * Speech to text (v2 §6.2, ADR 0018), behind a small interface so the
 * provider can change without touching the capture route.
 *
 * The audio lives only in memory for the length of the request: it is posted
 * to the provider and then dropped. Nothing is written to Storage or disk
 * (principle 5). No language is sent: the owner mixes Turkish and English, and
 * forcing one language hurts mixed speech.
 */
import "server-only";
import { budgetLeft, logCall, AI_BUDGET, type AiContext, type AiResult } from "./client";
import { MODEL_LIST_URLS, STT, sttUsd } from "./models";

export interface SttProvider {
  readonly model: string;
  transcribe(audio: Blob, filename: string, timeoutMs: number): Promise<{ text: string; seconds: number | null }>;
}

/** OpenAI's /v1/audio/transcriptions with gpt-transcribe, via plain fetch (no SDK). */
export class OpenAiStt implements SttProvider {
  readonly model = STT.id;
  constructor(private readonly apiKey: string) {}

  async transcribe(audio: Blob, filename: string, timeoutMs: number) {
    const form = new FormData();
    form.append("file", audio, filename); // the extension tells OpenAI the format
    form.append("model", this.model);
    // Don't set Content-Type: fetch writes the multipart boundary itself.
    const response = await fetch("https://api.openai.com/v1/audio/transcriptions", {
      method: "POST",
      headers: { Authorization: `Bearer ${this.apiKey}` },
      body: form,
      signal: AbortSignal.timeout(timeoutMs),
    });
    const body = (await response.json().catch(() => null)) as
      | { text?: string; usage?: { type?: string; seconds?: number }; error?: { message?: string } }
      | null;
    if (!response.ok) {
      const message = body?.error?.message ?? `HTTP ${response.status}`;
      if (response.status === 404 || /model/i.test(message)) {
        console.error(`[stt] ${this.model} rejected: ${message}. Check ${MODEL_LIST_URLS.openai} and update lib/ai/models.ts.`);
      }
      throw new Error(`speech-to-text failed: ${message}`.slice(0, 300));
    }
    const seconds = body?.usage?.type === "duration" && typeof body.usage.seconds === "number" ? body.usage.seconds : null;
    return { text: (body?.text ?? "").trim(), seconds };
  }
}

export function sttProvider(): SttProvider | null {
  const key = process.env.OPENAI_API_KEY?.trim();
  return key ? new OpenAiStt(key) : null;
}

/** "audio/mp4;codecs=mp4a.40.2" -> "memo.m4a" (OpenAI needs an extension-bearing name). */
export function audioFilename(mimeType: string): string {
  const base = mimeType.split(";")[0]!.trim().toLowerCase();
  const ext: Record<string, string> = {
    "audio/mp4": "m4a",
    "audio/x-m4a": "m4a",
    "audio/m4a": "m4a",
    "audio/aac": "m4a",
    "audio/webm": "webm",
    "video/webm": "webm",
    "audio/ogg": "ogg",
    "audio/wav": "wav",
    "audio/x-wav": "wav",
    "audio/mpeg": "mp3",
    "audio/flac": "flac",
  };
  return `memo.${ext[base] ?? "m4a"}`;
}

/** The longest recording the UI allows (3:00); also the cost ceiling per capture. */
export const MAX_RECORDING_SECONDS = 180;

export async function transcribe(
  ctx: AiContext,
  audio: Blob,
  mimeType: string,
  clientSeconds: number | null,
): Promise<AiResult<{ text: string; seconds: number }>> {
  const provider = sttProvider();
  if (!provider) return { ok: false, reason: "off", message: "Speech-to-text is off (no OpenAI key). Type instead." };
  if (!(await budgetLeft(ctx))) {
    await logCall(ctx, { feature: "stt", model: STT.id, ok: false, error: "budget reached" });
    return { ok: false, reason: "budget", message: AI_BUDGET };
  }
  const started = Date.now();
  // Billing is per minute of audio; the provider's own figure wins when it sends one.
  const fallbackSeconds = Math.min(MAX_RECORDING_SECONDS, Math.max(1, Math.round(clientSeconds ?? MAX_RECORDING_SECONDS)));
  try {
    const bare = new Blob([await audio.arrayBuffer()], { type: mimeType.split(";")[0] });
    // 25 s leaves room for parsing inside the capture route's 60 s limit.
    const result = await provider.transcribe(bare, audioFilename(mimeType), 25_000);
    const seconds = Math.round(result.seconds ?? fallbackSeconds);
    await logCall(ctx, {
      feature: "stt",
      model: provider.model,
      ok: result.text.length > 0,
      usd: sttUsd(seconds),
      audio_seconds: seconds,
      latency_ms: Date.now() - started,
      error: result.text ? null : "empty transcript",
    });
    if (!result.text) return { ok: false, reason: "invalid", message: "Couldn't hear anything in that recording. Try again, or type instead." };
    return { ok: true, data: { text: result.text, seconds }, usd: sttUsd(seconds) };
  } catch (err) {
    const message = err instanceof Error ? (err.name === "TimeoutError" ? "timeout" : err.message) : String(err);
    await logCall(ctx, { feature: "stt", model: provider.model, ok: false, latency_ms: Date.now() - started, error: message });
    return { ok: false, reason: "error", message: "Couldn't transcribe that. Your words weren't saved; type them instead." };
  }
}
