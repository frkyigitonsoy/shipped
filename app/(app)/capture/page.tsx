/**
 * /capture (v2 §6.1): say it (or type it), then review what Shipped understood.
 * /capture?mode=evening is what the evening notification opens.
 */
import type { Metadata } from "next";
import Link from "next/link";
import { getViewer } from "@/lib/viewer";
import { Recorder } from "./Recorder";

export const metadata: Metadata = { title: "Capture" };

export default async function CapturePage({ searchParams }: PageProps<"/capture">) {
  await getViewer();
  const { mode: rawMode } = await searchParams;
  const mode = rawMode === "evening" ? "evening" : "general";
  const aiOn = Boolean(process.env.ANTHROPIC_API_KEY?.trim());
  const sttOn = Boolean(process.env.OPENAI_API_KEY?.trim());

  return (
    <>
      <Link href="/" className="inline-flex min-h-11 items-center text-sm text-ink-2">
        ‹ Today
      </Link>
      <header className="pb-8 pt-2">
        <h1 className="font-serif text-[30px] leading-tight">{mode === "evening" ? "Close the day" : "Say it"}</h1>
        <p className="mt-1 text-ink-2">
          {mode === "evening"
            ? "Tell me about your day and tomorrow's first step."
            : "What moved, what's next, what you'll do and when. You'll review everything before it's saved."}
        </p>
        {!aiOn || !sttOn ? (
          <p className="mt-2 text-sm text-ink-3">{!aiOn ? "AI is off (no key): your words are saved, and you add things by hand." : "Speech-to-text is off (no key): type instead."}</p>
        ) : null}
      </header>
      <Recorder mode={mode} />
    </>
  );
}
