/**
 * Writing steps, shared by the step form (lib/actions/steps.ts) and by accepting
 * AI proposals (lib/actions/proposals.ts, break-it-down).
 *
 * Not a 'use server' file on purpose: these take an already-checked viewer and
 * must never be callable directly from the browser.
 */
import "server-only";
import { dbFailure } from "@/lib/db-errors";
import { firstIssue, stepTextField } from "@/lib/schemas";
import type { Viewer } from "@/lib/viewer";
import { fail, ok, type ActionResult } from "@/lib/actions/result";

/** Append steps to the end of an item's list, in order. Shared by the form and AI accepts. */
export async function appendSteps(
  viewer: Viewer,
  itemId: string,
  texts: string[],
  source: "manual" | "ai",
): Promise<ActionResult<{ ids: string[] }>> {
  const { data: item } = await viewer.supabase.from("items").select("id").eq("id", itemId).maybeSingle();
  if (!item) return fail("That item doesn't exist.");
  const clean: string[] = [];
  for (const t of texts) {
    const parsed = stepTextField.safeParse(t);
    if (!parsed.success) return fail(firstIssue(parsed.error));
    clean.push(parsed.data);
  }
  if (clean.length === 0) return ok({ ids: [] });

  const { data: last } = await viewer.supabase
    .from("steps")
    .select("position")
    .eq("item_id", itemId)
    .order("position", { ascending: false })
    .limit(1)
    .maybeSingle();
  const start = (last?.position ?? -1) + 1;
  const { data, error } = await viewer.supabase
    .from("steps")
    .insert(clean.map((text, i) => ({ user_id: viewer.userId, item_id: itemId, position: start + i, text, source })))
    .select("id");
  if (error) return dbFailure("appendSteps", error);
  return ok({ ids: (data ?? []).map((r) => r.id) });
}

/** Mark done once. Returns the text and item, so the UI can offer "Log it?". */
export async function completeStepCore(viewer: Viewer, id: string): Promise<ActionResult<{ text: string; itemId: string }>> {
  const { data: step } = await viewer.supabase.from("steps").select("id, item_id, text, done_at").eq("id", id).maybeSingle();
  if (!step) return fail("That step doesn't exist.");
  if (!step.done_at) {
    const { error } = await viewer.supabase.from("steps").update({ done_at: viewer.now.toISOString() }).eq("id", id).is("done_at", null);
    if (error) return dbFailure("completeStep", error);
  }
  return ok({ text: step.text, itemId: step.item_id });
}

