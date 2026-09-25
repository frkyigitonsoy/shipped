/**
 * Calling a server action from a button (not a form), safely.
 *
 * On a weak connection, or right after a deploy renamed an action, the call
 * itself can throw before the server ever answers. Inside a transition that
 * would bubble up to the error screen. This wrapper turns it into the same
 * { ok: false, message } shape every action already returns, so the button can
 * show a sentence and nothing on screen is lost. (Forms get the same treatment
 * from ActionForm's withNetworkErrors.)
 */
import { unstable_isUnrecognizedActionError, unstable_rethrow } from "next/navigation";
import type { ActionResult } from "@/lib/actions/result";

export async function callAction<T>(call: () => Promise<ActionResult<T>>): Promise<ActionResult<T>> {
  try {
    return await call();
  } catch (err) {
    unstable_rethrow(err); // let Next.js's own redirect()/notFound() through
    return {
      ok: false,
      message: unstable_isUnrecognizedActionError(err)
        ? "Shipped was just updated. Reload the app and try again."
        : "Couldn't reach Shipped. Check your connection and try again.",
    };
  }
}
