/**
 * POST /api/capture (v2 §6.1–6.3): a voice memo or typed text in, a capture id out.
 *
 * Voice: the audio arrives as multipart FormData, goes to speech-to-text in
 * memory and is dropped: it is never written to Storage or disk (principle 5).
 * Then the transcript is saved and turned into proposals the owner reviews at
 * /capture/<id>. A route handler (not a server action) because it takes a file
 * upload and needs up to a minute.
 */
import { saveCapture } from "@/lib/capture/run";
import { MAX_RECORDING_SECONDS, transcribe } from "@/lib/ai/stt";
import { findViewer } from "@/lib/viewer";

export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";

/** Vercel refuses request bodies over 4.5 MB; stay safely under it. */
const MAX_AUDIO_BYTES = 4 * 1024 * 1024;

export async function POST(request: Request): Promise<Response> {
  // Everything must finish inside maxDuration; the model call is fitted to what's left.
  const deadlineAt = Date.now() + 55_000;
  const viewer = await findViewer();
  if (!viewer) return Response.json({ error: "You've been logged out. Log in again and retry." }, { status: 401 });

  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > MAX_AUDIO_BYTES + 64 * 1024) {
    return Response.json({ error: "That recording is too large (over 4 MB). Try a shorter one, or type instead." }, { status: 413 });
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return Response.json({ error: "Couldn't read that upload. Try again." }, { status: 400 });
  }
  const mode = form.get("mode") === "evening" ? "evening" : "general";
  const audio = form.get("audio");
  const typed = typeof form.get("text") === "string" ? String(form.get("text")).trim() : "";

  let transcript: string;
  let source: "voice" | "text";
  let durationSeconds: number | null = null;

  if (audio instanceof File && audio.size > 0) {
    if (audio.size > MAX_AUDIO_BYTES) {
      return Response.json({ error: "That recording is too large (over 4 MB). Try a shorter one, or type instead." }, { status: 413 });
    }
    const claimed = Number(form.get("duration"));
    const seconds = Number.isFinite(claimed) && claimed > 0 ? Math.min(claimed, MAX_RECORDING_SECONDS) : null;
    const result = await transcribe(
      { db: viewer.supabase, userId: viewer.userId, tz: viewer.tz, now: viewer.now },
      audio,
      audio.type || "audio/mp4",
      seconds,
    );
    // The audio (File) goes out of scope here; nothing else holds it.
    if (!result.ok) return Response.json({ error: result.message }, { status: 422 });
    transcript = result.data.text;
    durationSeconds = result.data.seconds;
    source = "voice";
  } else if (typed.length > 0) {
    transcript = typed;
    source = "text";
  } else {
    return Response.json({ error: "Nothing to capture: record something or type a few words." }, { status: 400 });
  }

  const saved = await saveCapture(viewer, { source, mode, transcript, durationSeconds, deadlineAt });
  if (!saved.ok) return Response.json({ error: saved.message }, { status: 500 });
  return Response.json({ captureId: saved.captureId, dropped: saved.dropped, notice: saved.notice });
}
