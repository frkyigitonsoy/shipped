/**
 * The one shape every server action returns (spec §12, ADR 0010).
 *
 * Actions never throw at the UI. They either succeed with data or fail with a
 * sentence meant for a human, and the UI shows that sentence as-is. So nothing
 * crashes to a blank screen, and every error message is written with care.
 */
export type ActionResult<T = null> = { ok: true; data: T } | { ok: false; message: string };

export const ok = <T>(data: T): ActionResult<T> => ({ ok: true, data });
export const fail = (message: string): ActionResult<never> => ({ ok: false, message });

/** Used as the initial state for React's useActionState before the first submit. */
export const idle = null;
export type FormState<T = null> = ActionResult<T> | null;

/** The message for errors we didn't anticipate. The details go to the server log, not the screen. */
export function unexpected(where: string, error: unknown): ActionResult<never> {
  console.error(`[shipped] ${where}:`, error);
  return fail("Something went wrong on our side. Nothing was lost; try again in a moment.");
}
