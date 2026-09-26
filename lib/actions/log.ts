"use server";
/**
 * The shipped log: three lines about today (spec §9.3).
 * The entry's date is *your* today, computed in your time zone, not the
 * server's (ADR 0009). An entry is never deleted, so the count only goes up.
 */
import { insertLogEntry } from "@/lib/log";
import { refreshAll } from "@/lib/refresh";
import { firstIssue, formToObject, logEntrySchema } from "@/lib/schemas";
import { findViewer } from "@/lib/viewer";
import { fail, ok, type FormState } from "./result";

export async function saveLogEntry(_prev: FormState<{ count: number }>, form: FormData): Promise<FormState<{ count: number }>> {
  const viewer = await findViewer();
  if (!viewer) return fail("You've been logged out. Log in again and retry. (Copy your text first.)");

  const parsed = logEntrySchema.safeParse(formToObject(form));
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const saved = await insertLogEntry(viewer, parsed.data);
  if (!saved.ok) return saved;

  // The new total, for the brief confirmation ("That's 143.").
  const { count } = await viewer.supabase.from("log_entries").select("*", { count: "exact", head: true });
  refreshAll();
  return ok({ count: count ?? 0 });
}
