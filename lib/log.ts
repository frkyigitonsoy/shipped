/**
 * Writing a log entry, shared by the log form and by accepting a capture's
 * log_entry proposal (one path for writes). Server-only; callers refresh.
 */
import "server-only";
import type { z } from "zod";
import { dbFailure } from "@/lib/db-errors";
import type { logEntrySchema } from "@/lib/schemas";
import type { Viewer } from "@/lib/viewer";
import { ok, type ActionResult } from "@/lib/actions/result";

/** `entryDate`: the local day it happened; a capture accepted later keeps the capture's day. */
export async function insertLogEntry(
  viewer: Viewer,
  input: z.infer<typeof logEntrySchema>,
  entryDate: string = viewer.today,
): Promise<ActionResult<{ id: string }>> {
  const { data, error } = await viewer.supabase
    .from("log_entries")
    .insert({
      user_id: viewer.userId,
      entry_date: entryDate > viewer.today ? viewer.today : entryDate,
      moved_forward: input.moved_forward,
      learned: input.learned ?? null,
      first_step: input.first_step ?? null,
      item_id: input.item_id ?? null,
    })
    .select("id")
    .single();
  if (error) return dbFailure("saveLogEntry", error);
  return ok({ id: data.id });
}
