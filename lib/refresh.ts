/**
 * After a successful write, tell Next.js that every page's data may have changed.
 *
 * A server action that just returns a value does NOT re-render the page you're
 * on. Revalidating marks rendered pages as stale, so the current page and any
 * page you visit next show fresh data. The app is small, so "everything" is the
 * simplest correct choice: Today, Tracks and Log all show items and counts.
 */
import "server-only";
import { revalidatePath } from "next/cache";

export function refreshAll(): void {
  revalidatePath("/", "layout");
}
