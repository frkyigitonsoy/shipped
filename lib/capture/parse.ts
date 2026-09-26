/**
 * From a transcript to checked proposals (v2 §6.3). The model call is passed
 * in, so tests run it mocked; everything after it is plain code.
 */
import { AI_BUDGET, AI_OFF, type AiResult } from "@/lib/ai/client";
import { knownIds, type ContextPack } from "@/lib/ai/context";
import { capturePrompt, type CaptureOutput } from "@/lib/ai/prompts/capture";
import { checkProposals, type CheckedProposal } from "./validate";

export type CaptureMode = "general" | "evening";

export type ParseResult = { kept: CheckedProposal[]; dropped: number; notice: string | null };

export async function parseTranscript(
  input: { transcript: string; mode: CaptureMode; pack: ContextPack; now: Date; tz: string },
  call: (prompt: string) => Promise<AiResult<CaptureOutput>>,
): Promise<ParseResult> {
  const result = await call(capturePrompt({ transcript: input.transcript, mode: input.mode, context: input.pack }));
  if (!result.ok) {
    // AI failure degrades to v1 (principle 4): the transcript is kept, nothing blocks.
    const notice =
      result.reason === "off" ? AI_OFF : result.reason === "budget" ? AI_BUDGET : "Couldn't turn this into suggestions. Your words are saved below.";
    return { kept: [], dropped: 0, notice };
  }
  const { kept, dropped } = checkProposals(result.data.proposals, {
    transcript: input.transcript,
    known: knownIds(input.pack),
    now: input.now,
    tz: input.tz,
  });
  return { kept, dropped, notice: null };
}
