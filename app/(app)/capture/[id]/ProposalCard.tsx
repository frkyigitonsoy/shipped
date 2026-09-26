"use client";
/**
 * One proposal from a capture (v2 §6.4): what it would do, the words it came
 * from, and Accept / Edit then accept / Discard. Accept posts the proposal's
 * fields to the same write path as the manual forms (lib/actions/proposals.ts).
 */
import { useState } from "react";
import { acceptAllProposals, acceptProposal, discardProposal } from "@/lib/actions/proposals";
import { DEFAULT_PARK_DAYS, PLAN_ACTION_HINT, checkPlanAction } from "@/lib/rules";
import { addDays, formatInstant, type LocalDate } from "@/lib/time";
import { ActionForm } from "@/components/ActionForm";
import { ResolutionFields } from "@/components/ResolutionFields";
import { SubmitButton } from "@/components/SubmitButton";
import { Button, Field, Input, Textarea, cx } from "@/components/ui";

export type ProposalView = { id: string; kind: string; payload: Record<string, unknown>; quote: string; status: string };

export type CardContext = {
  today: LocalDate;
  tz: string;
  morningTime: string;
  tracks: { id: string; name: string; runs_bets: boolean; occupant: { id: string; title: string } | null }[];
  itemTitles: Record<string, string>;
  stepTexts: Record<string, string>;
  planTexts: Record<string, string>;
};

const LABELS: Record<string, string> = {
  log_entry: "Log",
  create_item: "New item",
  add_step: "Step",
  complete_step: "Step done",
  create_plan: "Plan",
  complete_plan: "Plan done",
  park_item: "Park",
  suggest_track: "New track",
};

const s = (v: unknown) => (v == null ? "" : String(v));

/** The payload as the flat fields the forms use (mirrors fieldsFromPayload on the server). */
function hiddenFields(kind: string, p: Record<string, unknown>): Record<string, string> {
  switch (kind) {
    case "park_item":
      return { id: s(p.item_id), park_reason: s(p.reason), review_on: s(p.review_on) };
    case "complete_step":
      return { id: s(p.step_id) };
    case "complete_plan":
      return { id: s(p.plan_id) };
    case "create_item":
      return { track_id: s(p.track_id), title: s(p.title), why: s(p.why), status: "live" };
    case "create_plan":
      return { date: s(p.date), time: s(p.time), trigger_place: s(p.trigger_place), action: s(p.action), item_id: s(p.item_id), step_id: s(p.step_id) };
    default:
      return Object.fromEntries(Object.entries(p).map(([k, v]) => [k, s(v)]));
  }
}

function Hidden({ fields }: { fields: Record<string, string> }) {
  return (
    <>
      {Object.entries(fields).map(([k, v]) => (v === "" ? null : <input key={k} type="hidden" name={k} value={v} />))}
    </>
  );
}

function Summary({ proposal, ctx }: { proposal: ProposalView; ctx: CardContext }) {
  const p = proposal.payload;
  const item = (id: unknown) => (id ? ctx.itemTitles[s(id)] : undefined);
  switch (proposal.kind) {
    case "log_entry":
      return (
        <div className="flex flex-col gap-1">
          <p className="text-[17px] leading-snug">{s(p.moved_forward)}</p>
          {p.learned ? <p className="text-sm text-ink-2">Learned: {s(p.learned)}</p> : null}
          {p.first_step ? <p className="text-sm text-ink-2">Tomorrow first: {s(p.first_step)}</p> : null}
          {item(p.item_id) ? <p className="text-xs text-ink-3">{item(p.item_id)}</p> : null}
        </div>
      );
    case "create_item": {
      const track = ctx.tracks.find((t) => t.id === p.track_id);
      return (
        <div className="flex flex-col gap-1">
          <p className="text-[17px] font-medium leading-snug">{s(p.title)}</p>
          {p.why ? <p className="text-sm text-ink-2">{s(p.why)}</p> : null}
          <p className="text-xs text-ink-3">in {track?.name ?? "a track"}</p>
        </div>
      );
    }
    case "add_step":
      return (
        <div className="flex flex-col gap-1">
          <p className="text-[17px] leading-snug">{s(p.text)}</p>
          <p className="text-xs text-ink-3">next step for {item(p.item_id) ?? "an item"}</p>
        </div>
      );
    case "complete_step":
      return <p className="text-[17px] leading-snug">{ctx.stepTexts[s(p.step_id)] ?? "A step"}: done</p>;
    case "create_plan":
      return (
        <p className="text-[17px] leading-snug">
          If {formatInstant(s(p.trigger_at), ctx.tz, "EEE d MMM, HH:mm")}
          {p.trigger_place ? ` ${s(p.trigger_place)}` : ""}, then I {s(p.action).replace(/[.!\s]+$/, "")}.
        </p>
      );
    case "complete_plan":
      return <p className="text-[17px] leading-snug">{ctx.planTexts[s(p.plan_id)] ?? "A plan"}: done</p>;
    case "park_item":
      return (
        <div className="flex flex-col gap-1">
          <p className="text-[17px] leading-snug">Park “{item(p.item_id) ?? "this item"}”</p>
          <p className="text-sm text-ink-2">
            {s(p.reason)} · look again {s(p.review_on)}
          </p>
        </div>
      );
    case "suggest_track":
      return (
        <div className="flex flex-col gap-1">
          <p className="text-[17px] font-medium leading-snug">{s(p.name)}</p>
          {p.description ? <p className="text-sm text-ink-2">{s(p.description)}</p> : null}
        </div>
      );
    default:
      return null;
  }
}

function EditFields({ proposal, ctx }: { proposal: ProposalView; ctx: CardContext }) {
  const p = proposal.payload;
  const id = (name: string) => `${proposal.id}-${name}`;
  const [status, setStatus] = useState<"live" | "parked">("live");
  switch (proposal.kind) {
    case "log_entry":
      return (
        <>
          {p.item_id ? <input type="hidden" name="item_id" value={s(p.item_id)} /> : null}
          <Field label="What moved forward?" htmlFor={id("moved")}>
            <Textarea id={id("moved")} name="moved_forward" required rows={2} defaultValue={s(p.moved_forward)} />
          </Field>
          <Field label="What did you learn? (optional)" htmlFor={id("learned")}>
            <Textarea id={id("learned")} name="learned" rows={2} defaultValue={s(p.learned)} />
          </Field>
          <Field label="Tomorrow's first step (optional)" htmlFor={id("first")}>
            <Textarea id={id("first")} name="first_step" rows={2} defaultValue={s(p.first_step)} />
          </Field>
        </>
      );
    case "create_item": {
      const track = ctx.tracks.find((t) => t.id === p.track_id);
      return (
        <>
          <input type="hidden" name="track_id" value={s(p.track_id)} />
          <Field label={`Title (in ${track?.name ?? "this track"})`} htmlFor={id("title")}>
            <Input id={id("title")} name="title" required minLength={3} maxLength={120} defaultValue={s(p.title)} />
          </Field>
          <Field label="Why this? (optional)" htmlFor={id("why")}>
            <Textarea id={id("why")} name="why" rows={2} defaultValue={s(p.why)} />
          </Field>
          <fieldset className="grid grid-cols-2 gap-2">
            <legend className="mb-1.5 text-sm font-medium text-ink-2">When?</legend>
            {(["live", "parked"] as const).map((v) => (
              <label
                key={v}
                className={cx(
                  "flex min-h-12 cursor-pointer items-center justify-center rounded-lg border text-[15px]",
                  status === v ? "border-ink-2 bg-paper-2 font-medium" : "border-rule text-ink-2",
                )}
              >
                <input type="radio" name="status" value={v} checked={status === v} onChange={() => setStatus(v)} className="sr-only" />
                {v === "live" ? "Live now" : "Park for later"}
              </label>
            ))}
          </fieldset>
          {status === "parked" ? (
            <>
              <Field label="Why later?" htmlFor={id("reason")}>
                <Textarea id={id("reason")} name="park_reason" required rows={2} />
              </Field>
              <Field label="Look at it again on" htmlFor={id("review")}>
                <Input id={id("review")} name="review_on" type="date" required min={addDays(ctx.today, 1)} defaultValue={addDays(ctx.today, DEFAULT_PARK_DAYS)} />
              </Field>
            </>
          ) : (
            <>
              {track?.runs_bets ? (
                <Field label="Gates, written now while you're calm" htmlFor={id("gates")} hint="Continue if… / Kill if…">
                  <Textarea id={id("gates")} name="gates" required rows={3} />
                </Field>
              ) : null}
              {track?.occupant ? <ResolutionFields currentId={track.occupant.id} currentTitle={track.occupant.title} today={ctx.today} /> : null}
            </>
          )}
        </>
      );
    }
    case "add_step":
      return (
        <>
          <input type="hidden" name="item_id" value={s(p.item_id)} />
          <Field label="Step" htmlFor={id("text")}>
            <Input id={id("text")} name="text" required minLength={3} maxLength={160} defaultValue={s(p.text)} />
          </Field>
        </>
      );
    case "create_plan":
      return (
        <>
          {p.item_id ? <input type="hidden" name="item_id" value={s(p.item_id)} /> : null}
          {p.step_id ? <input type="hidden" name="step_id" value={s(p.step_id)} /> : null}
          <div className="grid grid-cols-2 gap-3">
            <Field label="Day" htmlFor={id("date")}>
              <Input id={id("date")} name="date" type="date" required min={ctx.today} defaultValue={s(p.date)} />
            </Field>
            <Field label="Time" htmlFor={id("time")}>
              <Input id={id("time")} name="time" type="time" required defaultValue={s(p.time)} />
            </Field>
          </div>
          <Field label="Where (optional)" htmlFor={id("place")}>
            <Input id={id("place")} name="trigger_place" defaultValue={s(p.trigger_place)} />
          </Field>
          <Field label="…then I" htmlFor={id("action")}>
            <Textarea id={id("action")} name="action" required rows={2} defaultValue={s(p.action)} />
          </Field>
        </>
      );
    case "park_item":
      return (
        <>
          <input type="hidden" name="id" value={s(p.item_id)} />
          <Field label={`Why park “${ctx.itemTitles[s(p.item_id)] ?? "it"}”?`} htmlFor={id("reason")}>
            <Textarea id={id("reason")} name="park_reason" required rows={2} defaultValue={s(p.reason)} />
          </Field>
          <Field label="Look at it again on" htmlFor={id("review")}>
            <Input id={id("review")} name="review_on" type="date" required min={addDays(ctx.today, 1)} defaultValue={s(p.review_on)} />
          </Field>
        </>
      );
    case "suggest_track":
      return (
        <>
          <Field label="Track name" htmlFor={id("name")}>
            <Input id={id("name")} name="name" required minLength={2} maxLength={40} defaultValue={s(p.name)} />
          </Field>
          <Field label="Description (optional)" htmlFor={id("desc")}>
            <Input id={id("desc")} name="description" maxLength={200} defaultValue={s(p.description)} />
          </Field>
          <label className="flex min-h-12 cursor-pointer items-start gap-3 rounded-lg border border-rule px-4 py-3">
            <input type="checkbox" name="runs_bets" className="mt-1 accent-[var(--accent)]" />
            <span className="text-[15px]">Runs 6-week bets</span>
          </label>
          <p className="text-sm text-ink-3">Your active-track limit still applies.</p>
        </>
      );
    default:
      return null;
  }
}

export function ProposalCard({ proposal, ctx }: { proposal: ProposalView; ctx: CardContext }) {
  const kind = proposal.kind;
  const track = kind === "create_item" ? ctx.tracks.find((t) => t.id === proposal.payload.track_id) : undefined;
  // A new track, an item whose slot is taken / needs gates, or a plan too vague for
  // the plan rule goes straight to the form (the v1 dialog), instead of failing on Accept.
  const vaguePlan = kind === "create_plan" && !checkPlanAction(String(proposal.payload.action ?? "")).ok;
  const needsForm = kind === "suggest_track" || vaguePlan || (kind === "create_item" && Boolean(track?.occupant || track?.runs_bets));
  const editable = !["complete_step", "complete_plan"].includes(kind);
  const [editing, setEditing] = useState(false);
  const [gone, setGone] = useState<string | null>(null);
  const showForm = editing || needsForm;

  if (gone) return <p className="rounded-lg border border-rule px-4 py-3 text-sm text-ink-3">{gone}</p>;

  return (
    <article className="rounded-lg border border-rule px-4 py-3">
      <p className="mb-1 text-xs font-medium uppercase tracking-wide text-ink-3">{LABELS[kind] ?? kind}</p>
      {showForm ? (
        <ActionForm
          action={acceptProposal}
          onSuccess={() => setGone("Added.")}
          actions={
            <div className="flex gap-2">
              <SubmitButton className="flex-1">{needsForm && !editing ? "Accept" : "Save and accept"}</SubmitButton>
              {editing ? (
                <Button variant="quiet" onClick={() => setEditing(false)}>
                  Cancel
                </Button>
              ) : null}
            </div>
          }
        >
          <input type="hidden" name="proposal_id" value={proposal.id} />
          <input type="hidden" name="edited" value={editing || vaguePlan ? "1" : "0"} />
          {vaguePlan ? <p className="text-sm text-ink-2">Make the action concrete first. {PLAN_ACTION_HINT}</p> : null}
          <EditFields proposal={proposal} ctx={ctx} />
        </ActionForm>
      ) : (
        <Summary proposal={proposal} ctx={ctx} />
      )}
      <p className="mt-2 text-sm italic text-ink-3">“{proposal.quote}”</p>
      <div className="mt-3 flex flex-wrap items-center gap-x-1 gap-y-2">
        {!showForm ? (
          <ActionForm action={acceptProposal} onSuccess={() => setGone("Added.")} className="contents" actions={<SubmitButton className="min-h-10 px-4 text-sm">Accept</SubmitButton>}>
            <input type="hidden" name="proposal_id" value={proposal.id} />
            <Hidden fields={hiddenFields(kind, proposal.payload)} />
          </ActionForm>
        ) : null}
        {editable && !editing && !needsForm ? (
          <Button variant="secondary" className="min-h-10 px-4 text-sm" onClick={() => setEditing(true)}>
            Edit then accept
          </Button>
        ) : null}
        <ActionForm
          action={discardProposal}
          onSuccess={() => setGone("Discarded.")}
          className="contents"
          actions={
            <SubmitButton variant="quiet" className="min-h-10 text-sm" pendingLabel="…">
              Discard
            </SubmitButton>
          }
        >
          <input type="hidden" name="proposal_id" value={proposal.id} />
        </ActionForm>
      </div>
    </article>
  );
}

export function AcceptAll({ captureId, showButton }: { captureId: string; showButton: boolean }) {
  const [result, setResult] = useState<{ accepted: number; left: string[] } | null>(null);
  if (!showButton && !result) return null;
  return (
    <div className="mb-4">
      {showButton ? (
        <ActionForm
          action={acceptAllProposals}
          onSuccess={setResult}
          actions={
            <SubmitButton variant="secondary" className="w-full" pendingLabel="Adding…">
              Accept all
            </SubmitButton>
          }
        >
          <input type="hidden" name="capture_id" value={captureId} />
        </ActionForm>
      ) : null}
      {result ? (
        <div className="mt-2 text-sm text-ink-2" role="status">
          <p>
            Added {result.accepted}.{result.left.length ? ` ${result.left.length} need${result.left.length === 1 ? "s" : ""} you:` : ""}
          </p>
          {result.left.length ? (
            <ul className="mt-1 list-disc pl-5">
              {result.left.map((m, i) => (
                <li key={i}>{m}</li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
