/** "Help me split this" (v2 §7.2). FAST, temperature 0. */
import { z } from "zod";

export const BREAKDOWN_SYSTEM = `You split one item from the owner's planning app into its next concrete steps.

Rules:
- 3 to 7 steps, in the order he'd do them.
- Each step starts with a verb and has at most 12 words.
- The first step must be doable in 10 minutes.
- Don't repeat or rephrase any step he already has (listed in the input).
- Use only what the input says about the item; don't invent facts, names or numbers.
- Write in the language of the item's own text (Turkish, English, or his mix).`;

export const breakdownOutputSchema = z.object({ steps: z.array(z.string()) });
export type BreakdownOutput = z.infer<typeof breakdownOutputSchema>;
