"use server";
/**
 * Accepting or discarding what a capture proposed (v2 §6.4, principles 1–2).
 *
 * Nothing the model suggested is written until the owner taps Accept. Accepting
 * calls the very same code as the manual forms (lib/items.ts, lib/steps.ts,
 * lib/plans.ts, lib/log.ts, lib/tracks.ts), so every v1 rule applies: one live
 * item per track, a reason and date to park, a concrete plan action…
 * A rule conflict comes back as the usual sentence, and the card stays pending.
 */
import { dbFailure } from "@/lib/db-errors";
import { createItemCore, demote } from "@/lib/items";
import { insertLogEntry } from "@/lib/log";
import { insertPlan, markPlanDoneCore } from "@/lib/plans";
import { refreshAll } from "@/lib/refresh";
import {
  firstIssue,
  formToObject,
  logEntrySchema,
  newItemSchema,
  newStepSchema,
  newTrackSchema,
  parkSchema,
  planIdSchema,
  planSchema,
  resolutionFromForm,
  stepIdSchema,
  uuidField,
} from "@/lib/schemas";
import { appendSteps, completeStepCore } from "@/lib/steps";
import type { Json } from "@/lib/supabase/database.types";
import { localDate } from "@/lib/time";
import { createTrackCore } from "@/lib/tracks";
import { findViewer, type Viewer } from "@/lib/viewer";
import { fail, ok, type ActionResult, type FormState } from "./result";

const NOT_LOGGED_IN = "You've been logged out. Log in again and retry.";

type Fields = Record<string, string>;

/** The stored payload as the flat fields the forms use (so both paths are identical). */
function fieldsFromPayload(kind: string, payload: Record<string, unknown>): Fields {
  const s = (v: unknown) => (v == null ? "" : String(v));
  switch (kind) {
    case "park_item":
      return { id: s(payload.item_id), park_reason: s(payload.reason), review_on: s(payload.review_on) };
    case "complete_step":
      return { id: s(payload.step_id) };
    case "complete_plan":
      return { id: s(payload.plan_id) };
    case "create_item":
      return { track_id: s(payload.track_id), title: s(payload.title), why: s(payload.why), status: "live" };
    default:
      return Object.fromEntries(Object.entries(payload).map(([k, v]) => [k, s(v)]));
  }
}

/** The local day a capture was made, so its log entries land on that day. */
async function captureDay(viewer: Viewer, proposalId: string): Promise<string> {
  const { data } = await viewer.supabase.from("proposals").select("captures(created_at)").eq("id", proposalId).maybeSingle();
  const created = data?.captures?.created_at;
  return created ? localDate(new Date(created), viewer.tz) : viewer.today;
}

/** Run one proposal through the normal write path. Returns the id of what was written. */
async function apply(
  viewer: Viewer,
  kind: string,
  f: Fields,
  proposalId: string,
): Promise<ActionResult<{ resultId: string | null; payload: Record<string, unknown> }>> {
  switch (kind) {
    case "log_entry": {
      const p = logEntrySchema.safeParse(f);
      if (!p.success) return fail(firstIssue(p.error));
      const r = await insertLogEntry(viewer, p.data, await captureDay(viewer, proposalId));
      return r.ok ? ok({ resultId: r.data.id, payload: p.data }) : r;
    }
    case "create_item": {
      const p = newItemSchema.safeParse({ ...f, resolution: resolutionFromForm(f) });
      if (!p.success) return fail(firstIssue(p.error));
      const r = await createItemCore(viewer, p.data);
      const { resolution: _r, ...payload } = p.data;
      return r.ok ? ok({ resultId: r.data.id, payload }) : r;
    }
    case "add_step": {
      const p = newStepSchema.safeParse(f);
      if (!p.success) return fail(firstIssue(p.error));
      const r = await appendSteps(viewer, p.data.item_id, [p.data.text], "ai");
      return r.ok ? ok({ resultId: r.data.ids[0] ?? null, payload: p.data }) : r;
    }
    case "complete_step": {
      const p = stepIdSchema.safeParse(f);
      if (!p.success) return fail(firstIssue(p.error));
      const r = await completeStepCore(viewer, p.data.id);
      return r.ok ? ok({ resultId: p.data.id, payload: { step_id: p.data.id } }) : r;
    }
    case "create_plan": {
      const p = planSchema.safeParse(f);
      if (!p.success) return fail(firstIssue(p.error));
      const r = await insertPlan(viewer, p.data);
      return r.ok ? ok({ resultId: r.data.id, payload: p.data }) : r;
    }
    case "complete_plan": {
      const p = planIdSchema.safeParse(f);
      if (!p.success) return fail(firstIssue(p.error));
      const r = await markPlanDoneCore(viewer, p.data.id);
      return r.ok ? ok({ resultId: p.data.id, payload: { plan_id: p.data.id } }) : r;
    }
    case "park_item": {
      const p = parkSchema.safeParse(f);
      if (!p.success) return fail(firstIssue(p.error));
      const r = await demote(viewer, p.data.id, { kind: "park", park_reason: p.data.park_reason, review_on: p.data.review_on });
      return r.ok ? ok({ resultId: p.data.id, payload: { item_id: p.data.id, reason: p.data.park_reason, review_on: p.data.review_on } }) : r;
    }
    case "suggest_track": {
      const p = newTrackSchema.safeParse(f);
      if (!p.success) return fail(firstIssue(p.error));
      const r = await createTrackCore(viewer, p.data);
      return r.ok ? ok({ resultId: r.data.id, payload: { name: p.data.name, description: p.data.description ?? null } }) : r;
    }
    default:
      return fail("Unknown suggestion.");
  }
}

async function pendingProposal(viewer: Viewer, id: string) {
  const { data } = await viewer.supabase.from("proposals").select("id, kind, payload, status").eq("id", id).maybeSingle();
  return data;
}

async function resolve(viewer: Viewer, id: string, status: "accepted" | "edited" | "rejected", resultId: string | null, payload?: Record<string, unknown>) {
  const { error } = await viewer.supabase
    .from("proposals")
    .update({ status, result_id: resultId, resolved_at: viewer.now.toISOString(), ...(payload ? { payload: payload as Json } : {}) })
    .eq("id", id)
    .eq("status", "pending");
  return error ? dbFailure("resolveProposal", error) : ok(null);
}

/**
 * Accept one proposal. The form carries the (possibly edited) fields; `edited=1`
 * marks "Edit then accept".
 */
export async function acceptProposal(_prev: FormState, form: FormData): Promise<FormState> {
  const viewer = await findViewer();
  if (!viewer) return fail(NOT_LOGGED_IN);
  const fields = formToObject(form);
  const id = uuidField.safeParse(fields.proposal_id);
  if (!id.success) return fail("That suggestion doesn't exist.");

  const proposal = await pendingProposal(viewer, id.data);
  if (!proposal) return fail("That suggestion doesn't exist.");
  if (proposal.status !== "pending") return ok(null); // already handled (another tab)

  const { proposal_id: _id, edited, ...rest } = fields;
  const result = await apply(viewer, proposal.kind, rest, proposal.id);
  if (!result.ok) return result;
  const marked = await resolve(viewer, proposal.id, edited === "1" ? "edited" : "accepted", result.data.resultId, result.data.payload);
  refreshAll();
  return marked;
}

export async function discardProposal(_prev: FormState, form: FormData): Promise<FormState> {
  const viewer = await findViewer();
  if (!viewer) return fail(NOT_LOGGED_IN);
  const id = uuidField.safeParse(formToObject(form).proposal_id);
  if (!id.success) return fail("That suggestion doesn't exist.");
  const r = await resolve(viewer, id.data, "rejected", null);
  if (r.ok) refreshAll();
  return r;
}

/**
 * "Accept all": each pending proposal of this capture, as proposed, in order.
 * Ones that need a decision (a track suggestion, a live slot already taken)
 * stay pending with their reason.
 */
export async function acceptAllProposals(_prev: FormState<{ accepted: number; left: string[] }>, form: FormData): Promise<FormState<{ accepted: number; left: string[] }>> {
  const viewer = await findViewer();
  if (!viewer) return fail(NOT_LOGGED_IN);
  const captureId = uuidField.safeParse(formToObject(form).capture_id);
  if (!captureId.success) return fail("That capture doesn't exist.");

  const { data: pending, error } = await viewer.supabase
    .from("proposals")
    .select("id, kind, payload")
    .eq("capture_id", captureId.data)
    .eq("status", "pending")
    .order("created_at");
  if (error) return dbFailure("acceptAllProposals", error);

  let accepted = 0;
  const left: string[] = [];
  for (const p of pending ?? []) {
    if (p.kind === "suggest_track") {
      left.push("A new track needs your go-ahead.");
      continue;
    }
    const result = await apply(viewer, p.kind, fieldsFromPayload(p.kind, (p.payload ?? {}) as Record<string, unknown>), p.id);
    if (!result.ok) {
      left.push(result.message);
      continue;
    }
    const marked = await resolve(viewer, p.id, "accepted", result.data.resultId, result.data.payload);
    if (marked.ok) accepted++;
  }
  refreshAll();
  return ok({ accepted, left });
}
