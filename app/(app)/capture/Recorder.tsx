"use client";
/**
 * The capture screen (v2 §6.1): tap to record, tap to stop, a visible timer,
 * a hard stop at 3:00. Or type instead. Either way it's POSTed to /api/capture,
 * and you land on the review of what it understood.
 *
 * iOS rules: the microphone permission prompt must come straight from the tap
 * (getUserMedia is the first await in the handler), and Safari records
 * audio/mp4, Chrome audio/webm. We keep the bitrate low so 3 minutes stays
 * well under Vercel's 4.5 MB upload limit.
 */
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button, FormError, Textarea, cx } from "@/components/ui";

const MAX_SECONDS = 180;

function pickMimeType(): string {
  for (const t of ["audio/mp4", "audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus"]) {
    if (typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(t)) return t;
  }
  return "";
}

type State = "idle" | "recording" | "sending";

export function Recorder({ mode }: { mode: "general" | "evening" }) {
  const router = useRouter();
  const [state, setState] = useState<State>("idle");
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [typing, setTyping] = useState(false);
  const [text, setText] = useState("");
  const recorder = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const startedAt = useRef(0);
  const ticker = useRef<number | undefined>(undefined);
  const stream = useRef<MediaStream | null>(null);
  // The last recording, kept (in memory only) until the server has it, so a
  // failed send can be retried without talking again.
  const unsent = useRef<{ blob: Blob; name: string; duration: number } | null>(null);
  const [canRetry, setCanRetry] = useState(false);

  // Leaving the screen mid-recording: stop the mic and don't send.
  useEffect(
    () => () => {
      window.clearInterval(ticker.current);
      const rec = recorder.current;
      if (rec) {
        rec.onstop = null;
        if (rec.state === "recording") rec.stop();
      }
      stream.current?.getTracks().forEach((t) => t.stop());
    },
    [],
  );

  function forgetRecording() {
    unsent.current = null;
    setCanRetry(false);
  }

  function sendRecording() {
    const r = unsent.current;
    if (!r) return;
    const body = new FormData();
    body.append("audio", r.blob, r.name);
    body.append("duration", String(r.duration));
    void send(body);
  }

  async function send(body: FormData) {
    setState("sending");
    setError(null);
    try {
      body.append("mode", mode);
      const response = await fetch("/api/capture", { method: "POST", body });
      const json = (await response.json().catch(() => ({}))) as { captureId?: string; dropped?: number; notice?: string | null; error?: string };
      if (!response.ok || !json.captureId) {
        setState("idle");
        setCanRetry(unsent.current != null);
        setError(json.error ?? "Couldn't send that. Check your connection and try again.");
        return;
      }
      forgetRecording();
      const q = new URLSearchParams();
      if (json.dropped) q.set("dropped", String(json.dropped));
      if (json.notice) q.set("notice", json.notice);
      router.push(`/capture/${json.captureId}${q.size ? `?${q}` : ""}`);
    } catch {
      setState("idle");
      setCanRetry(unsent.current != null);
      setError("Couldn't reach Shipped. Check your connection and try again.");
    }
  }

  async function start() {
    setError(null);
    forgetRecording();
    let mic: MediaStream;
    try {
      // First await in the tap handler, or iOS refuses the prompt.
      mic = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      setError("Shipped can't use the microphone. Allow it in Settings → Safari (or your browser) → Microphone, or type instead.");
      return;
    }
    const mimeType = pickMimeType();
    stream.current = mic;
    const rec = new MediaRecorder(mic, { ...(mimeType ? { mimeType } : {}), audioBitsPerSecond: 64_000 });
    chunks.current = [];
    rec.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.current.push(e.data);
    };
    rec.onstop = () => {
      mic.getTracks().forEach((t) => t.stop());
      stream.current = null;
      window.clearInterval(ticker.current);
      const duration = Math.round((Date.now() - startedAt.current) / 1000);
      const type = rec.mimeType || mimeType || "audio/mp4";
      const blob = new Blob(chunks.current, { type });
      chunks.current = []; // the audio lives only until it's sent
      if (blob.size === 0) {
        setState("idle");
        setError("Nothing was recorded. Try again, or type instead.");
        return;
      }
      unsent.current = { blob, name: type.includes("webm") ? "memo.webm" : "memo.m4a", duration };
      sendRecording();
    };
    recorder.current = rec;
    startedAt.current = Date.now();
    setSeconds(0);
    rec.start(1_000);
    setState("recording");
    ticker.current = window.setInterval(() => {
      const s = Math.floor((Date.now() - startedAt.current) / 1000);
      setSeconds(s);
      if (s >= MAX_SECONDS) stop();
    }, 250);
  }

  function stop() {
    window.clearInterval(ticker.current);
    if (recorder.current?.state === "recording") recorder.current.stop();
  }

  const mm = Math.floor(seconds / 60);
  const ss = seconds % 60;

  if (state === "sending") {
    return <p className="py-16 text-center font-serif text-2xl text-ink-2">Listening back…</p>;
  }

  return (
    <div className="flex flex-col items-center gap-6">
      {!typing ? (
        <>
          <button
            type="button"
            onClick={state === "recording" ? stop : start}
            aria-label={state === "recording" ? "Stop recording" : "Start recording"}
            className={cx(
              "flex size-28 items-center justify-center rounded-full text-accent-ink shadow-[0_8px_24px_-8px_rgb(0_0_0/0.35)] transition-colors",
              state === "recording" ? "bg-ink" : "bg-accent",
            )}
          >
            {state === "recording" ? <span className="size-8 rounded-md bg-paper" /> : <MicIcon className="size-10" />}
          </button>
          <p className="tabular text-lg text-ink-2" aria-live="polite">
            {state === "recording"
              ? `${mm}:${String(ss).padStart(2, "0")} / 3:00`
              : "Tap to talk. Tap again when you're done."}
          </p>
          {state === "idle" && canRetry ? (
            <div className="grid w-full grid-cols-2 gap-2">
              <Button onClick={sendRecording}>Try again</Button>
              <Button variant="secondary" onClick={forgetRecording}>
                Discard
              </Button>
            </div>
          ) : null}
          {state === "idle" && !canRetry ? (
            <Button variant="quiet" className="text-sm" onClick={() => setTyping(true)}>
              Type instead
            </Button>
          ) : null}
        </>
      ) : (
        <form
          className="flex w-full flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!text.trim()) return;
            const body = new FormData();
            body.append("text", text);
            void send(body);
          }}
        >
          <label htmlFor="capture-text" className="sr-only">
            What's on your mind
          </label>
          <Textarea id="capture-text" rows={6} value={text} onChange={(e) => setText(e.target.value)} autoFocus maxLength={6000} />
          <div className="grid grid-cols-2 gap-2">
            <Button type="submit" disabled={!text.trim()}>
              Send
            </Button>
            <Button variant="secondary" onClick={() => setTyping(false)}>
              Talk instead
            </Button>
          </div>
        </form>
      )}
      <FormError message={error} />
    </div>
  );
}

export function MicIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7" />
    </svg>
  );
}
