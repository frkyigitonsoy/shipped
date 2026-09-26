/**
 * Saving a capture and its proposals (v2 §6.2–6.3). Server-only; called by
 * POST /api/capture (voice or text) for the logged-in owner.
 */
import "server-only";
import { callClaude, TIMEOUTS } from "@/lib/ai/client";
import { buildContextPack } from "@/lib/ai/context";
import { FAST } from "@/lib/ai/models";
import { CAPTURE_SYSTEM, captureOutputSchema } from "@/lib/ai/prompts/capture";
import type { Json } from "@/lib/supabase/database.types";
import type { Viewer } from "@/lib/viewer";
import { parseTranscript, type CaptureMode } from "./parse";

export const MAX_TRANSCRIPT_CHARS = 6_000;

export async function saveCapture(
  viewer: Viewer,
  input: { source: "voice" | "text"; mode: CaptureMode; transcript: string; durationSeconds: number | null; deadlineAt?: number },
): Promise<{ ok: true; captureId: string; dropped: number; notice: string | null } | { ok: false; message: string }> {
  const transcript = input.transcript.trim().slice(0, MAX_TRANSCRIPT_CHARS);
  const { data: capture, error } = await viewer.supabase
    .from("captures")
    .insert({ user_id: viewer.userId, source: input.source, mode: input.mode, transcript, duration_seconds: input.durationSeconds })
    .select("id")
    .single();
  if (error) {
    console.error("[capture] insert:", error.message);
    return { ok: false, message: "Couldn't save that. Try again in a moment." };
  }

  const ctx = { db: viewer.supabase, userId: viewer.userId, tz: viewer.tz, now: viewer.now };
  const pack = await buildContextPack(
    viewer.supabase,
    { userId: viewer.userId, tz: viewer.tz, morning_time: viewer.settings.morning_time, evening_time: viewer.settings.evening_time },
    viewer.now,
  );
  const parsed = await parseTranscript({ transcript, mode: input.mode, pack, now: viewer.now, tz: viewer.tz }, (prompt) =>
    callClaude(ctx, {
      feature: "capture_parse",
      model: FAST,
      system: CAPTURE_SYSTEM,
      prompt,
      schema: captureOutputSchema,
      timeoutMs: TIMEOUTS.fast,
      maxTokens: 3_000,
      temperature: 0,
      deadlineAt: input.deadlineAt,
    }),
  );

  if (parsed.kept.length > 0) {
    const { error: pErr } = await viewer.supabase.from("proposals").insert(
      parsed.kept.map((p) => ({
        user_id: viewer.userId,
        capture_id: capture.id,
        kind: p.kind,
        quote: p.quote,
        payload: p.payload as Json,
      })),
    );
    if (pErr) {
      console.error("[capture] proposals insert:", pErr.message);
      return { ok: true, captureId: capture.id, dropped: parsed.dropped, notice: "Your words are saved, but the suggestions couldn't be stored." };
    }
  }
  return { ok: true, captureId: capture.id, dropped: parsed.dropped, notice: parsed.notice };
}
