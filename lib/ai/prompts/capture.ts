/**
 * Capture parsing (v2 §6.3): turn what the owner said into suggestions.
 * FAST model, temperature 0. The output is only ever a *proposal*: nothing is
 * written until the owner taps Accept (principle 1).
 */
import { z } from "zod";

export const CAPTURE_SYSTEM = `You turn what the owner said into structured suggestions for his planning app. You never invent anything he didn't say.

Rules:
- Every proposal MUST include "quote": the exact words from the transcript it is based on, copied verbatim.
- Keep his language: if he spoke Turkish, write Turkish; if mixed, keep his wording.
- Match items, steps and plans to existing ones in the context by id when he refers to them. Only propose create_item when nothing existing fits.
- Resolve relative times ("tomorrow morning", "Thursday", "yarın sabah") using the local date/time in the context. "Morning" with no time = his morning_time.
- A plan needs a concrete action. If he only expressed an intention with no time, propose add_step instead of create_plan.
- Past tense about work done today = log_entry. Several things done = one log_entry per distinct thing, max 5.
- In evening mode: prefer log_entry; if he mentions what he'll do first tomorrow, put it in first_step of the most relevant log_entry.
- Only propose suggest_track if he clearly describes a new, ongoing area of his life that fits no existing track.
- If nothing actionable was said, return an empty list.
- One sentence often holds two things: what he did (log_entry) and what he will do (create_plan or add_step). Split them; each proposal quotes only its own part.
- A plan's "action" is a concrete first move of at least 4 words, in his language (e.g. "teklifin ilk paragrafını yaz", "open the offer doc and write the intro"), not a bare verb.

Example (English, for the shape only):
Transcript: "Sent the invoice to Deniz today. Tomorrow at 10 I'll call the bank about the loan."
Proposals:
- log_entry, quote "Sent the invoice to Deniz today", moved_forward "Sent the invoice to Deniz"
- create_plan, quote "Tomorrow at 10 I'll call the bank about the loan", trigger_at_local "<tomorrow>T10:00", action "call the bank about the loan"

Field notes:
- ids must be copied exactly from the context; use null when nothing fits.
- create_plan.trigger_at_local is local wall-clock time, "YYYY-MM-DDTHH:MM".
- park_item.review_on is a local date, "YYYY-MM-DD", after today.
- Unused optional fields are null.`;

const quote = z.string();

export const captureOutputSchema = z.object({
  proposals: z.array(
    z.discriminatedUnion("kind", [
      z.object({
        kind: z.literal("log_entry"),
        quote,
        payload: z.object({
          moved_forward: z.string(),
          learned: z.string().nullable(),
          first_step: z.string().nullable(),
          item_id: z.string().nullable(),
        }),
      }),
      z.object({
        kind: z.literal("create_item"),
        quote,
        payload: z.object({ track_id: z.string(), title: z.string(), why: z.string().nullable() }),
      }),
      z.object({ kind: z.literal("add_step"), quote, payload: z.object({ item_id: z.string(), text: z.string() }) }),
      z.object({ kind: z.literal("complete_step"), quote, payload: z.object({ step_id: z.string() }) }),
      z.object({
        kind: z.literal("create_plan"),
        quote,
        payload: z.object({
          trigger_at_local: z.string(),
          trigger_place: z.string().nullable(),
          action: z.string(),
          item_id: z.string().nullable(),
          step_id: z.string().nullable(),
        }),
      }),
      z.object({ kind: z.literal("complete_plan"), quote, payload: z.object({ plan_id: z.string() }) }),
      z.object({
        kind: z.literal("park_item"),
        quote,
        payload: z.object({ item_id: z.string(), reason: z.string(), review_on: z.string() }),
      }),
      z.object({
        kind: z.literal("suggest_track"),
        quote,
        payload: z.object({ name: z.string(), description: z.string().nullable() }),
      }),
    ]),
  ),
});

export type CaptureOutput = z.infer<typeof captureOutputSchema>;
export type RawProposal = CaptureOutput["proposals"][number];

export function capturePrompt(input: { transcript: string; mode: "general" | "evening"; context: unknown }): string {
  return [
    `Mode: ${input.mode}`,
    `Context (JSON):\n${JSON.stringify(input.context)}`,
    `Transcript:\n"""\n${input.transcript}\n"""`,
  ].join("\n\n");
}
