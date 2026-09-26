/** The plan check (v2 §7.4). FAST, temperature 0. Never blocks saving. */
import { z } from "zod";

export const PLAN_CHECK_SYSTEM = `You check one if-then plan from the owner's planning app: "If <time/place>, then I <action>."

A good action is concrete enough to start without thinking: a visible first move ("open the draft and write the intro"), not an intention ("work on the project").

If the action is already concrete, return {"ok": true}.
Otherwise return {"ok": false, "issue": "<at most 15 words>", "suggestion": "<the same meaning, more concrete, as an action phrase>"}.
Keep his language and his meaning; don't add new tasks, names or numbers.`;

export const planCheckOutputSchema = z.object({
  ok: z.boolean(),
  issue: z.string().nullable(),
  suggestion: z.string().nullable(),
});
export type PlanCheckOutput = z.infer<typeof planCheckOutputSchema>;
