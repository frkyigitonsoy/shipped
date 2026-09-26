"use client";
/**
 * The interactive parts of /tracks: buttons that open a sheet with a small
 * form, which calls a server action from lib/actions/items.ts.
 *
 * The page itself (page.tsx) is a Server Component: it reads the items and
 * decides what to show. These components only handle taps and forms, which is
 * why they're Client Components.
 */
import { useEffect, useState } from "react";
import Link from "next/link";
import { createItem, makeItemLive, markItemDone, parkItem, retireItem } from "@/lib/actions/items";
import { DEFAULT_PARK_DAYS } from "@/lib/rules";
import { addDays, type LocalDate } from "@/lib/time";
import { ActionForm } from "@/components/ActionForm";
import { ResolutionFields } from "@/components/ResolutionFields";
import { Sheet } from "@/components/Sheet";
import { SubmitButton } from "@/components/SubmitButton";
import { Button, Field, Input, Textarea, buttonStyles, cx } from "@/components/ui";

type ItemRef = { id: string; title: string };
/** The track an item belongs to, as the add form needs it. */
export type TrackRef = { id: string; name: string; runs_bets: boolean };
/** The live item currently in the way, if any, and whether it's blocked at its gate. */
export type Occupant = (ItemRef & { pastGate: boolean }) | null;

// ---------------------------------------------------------------------------
// Live item: Park / Retire / Done
// ---------------------------------------------------------------------------

/** The gate review page, remembering where to come back to (e.g. the weekly review). */
function gateHref(itemId: string, gateReturn?: string) {
  return gateReturn ? `/tracks/${itemId}/gate?back=${encodeURIComponent(gateReturn)}` : `/tracks/${itemId}/gate`;
}

export function LiveItemActions({
  item,
  today,
  pastGate,
  gateReturn,
}: {
  item: ItemRef;
  today: LocalDate;
  pastGate: boolean;
  gateReturn?: string;
}) {
  const [open, setOpen] = useState<"park" | "retire" | "done" | null>(null);
  const close = () => setOpen(null);

  if (pastGate) {
    return (
      <Link href={gateHref(item.id, gateReturn)} className={cx(buttonStyles.primary, "w-full")}>
        Do the gate review
      </Link>
    );
  }

  return (
    <>
      <div className="grid grid-cols-3 gap-2">
        <Button variant="secondary" onClick={() => setOpen("park")}>Park</Button>
        <Button variant="secondary" onClick={() => setOpen("retire")}>Retire</Button>
        <Button variant="secondary" onClick={() => setOpen("done")}>Done</Button>
      </div>

      <Sheet open={open === "park"} onClose={close} title={`Park “${item.title}”`}>
        <ParkForm id={item.id} today={today} onDone={close} />
      </Sheet>
      <Sheet open={open === "retire"} onClose={close} title={`Retire “${item.title}”`}>
        <RetireForm id={item.id} onDone={close} />
      </Sheet>
      <Sheet open={open === "done"} onClose={close} title="Mark it done?">
        <ActionForm
          action={markItemDone}
          onSuccess={close}
          actions={<SubmitButton pendingLabel="Saving…">Yes, it&apos;s done</SubmitButton>}
        >
          <input type="hidden" name="id" value={item.id} />
          <p className="text-ink-2">
            &ldquo;{item.title}&rdquo; moves to Done. The track frees up for the next thing.
          </p>
        </ActionForm>
      </Sheet>
    </>
  );
}

function ParkForm({ id, today, onDone, defaultReason, label = "Park it" }: { id: string; today: LocalDate; onDone: () => void; defaultReason?: string | null; label?: string }) {
  return (
    <ActionForm action={parkItem} onSuccess={onDone} actions={<SubmitButton>{label}</SubmitButton>}>
      <input type="hidden" name="id" value={id} />
      <Field label="Why park it?" htmlFor="park_reason" hint="One line is enough.">
        <Textarea id="park_reason" name="park_reason" required rows={2} data-autofocus defaultValue={defaultReason ?? ""} />
      </Field>
      <Field label="Look at it again on" htmlFor="review_on">
        <Input id="review_on" name="review_on" type="date" required min={addDays(today, 1)} defaultValue={addDays(today, DEFAULT_PARK_DAYS)} />
      </Field>
    </ActionForm>
  );
}

function RetireForm({ id, onDone }: { id: string; onDone: () => void }) {
  return (
    <ActionForm action={retireItem} onSuccess={onDone} actions={<SubmitButton>Retire it</SubmitButton>}>
      <input type="hidden" name="id" value={id} />
      <Field label="The lesson, in one sentence" htmlFor="lesson" hint="What would you tell yourself before starting it?">
        <Textarea id="lesson" name="lesson" required rows={3} data-autofocus />
      </Field>
    </ActionForm>
  );
}

// ---------------------------------------------------------------------------
// Parked item: Make live (with the forced dialog) / Retire
// ---------------------------------------------------------------------------

export function ParkedItemActions({
  item,
  occupant,
  today,
  due = false,
  reason = null,
  gateReturn,
  needsGates = false,
}: {
  item: ItemRef;
  occupant: Occupant;
  today: LocalDate;
  /** Up for review: also offer "keep parked" (a new review date). */
  due?: boolean;
  reason?: string | null;
  gateReturn?: string;
  /** Its track runs 6-week bets and it has no gates yet: ask for them when it goes live. */
  needsGates?: boolean;
}) {
  const [open, setOpen] = useState<"live" | "retire" | "keep" | null>(null);
  const close = () => setOpen(null);

  return (
    <>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" className="min-h-10 px-4 text-sm" onClick={() => setOpen("live")}>
          Make live
        </Button>
        {due ? (
          <Button variant="secondary" className="min-h-10 px-4 text-sm" onClick={() => setOpen("keep")}>
            Keep parked
          </Button>
        ) : null}
        <Button variant="quiet" className="min-h-10 text-sm" onClick={() => setOpen("retire")}>
          Retire
        </Button>
      </div>

      <Sheet open={open === "keep"} onClose={close} title={`Keep “${item.title}” parked`}>
        <ParkForm id={item.id} today={today} onDone={close} defaultReason={reason} label="Keep it parked" />
      </Sheet>

      <Sheet open={open === "live"} onClose={close} title={`Make “${item.title}” live`}>
        {occupant?.pastGate ? (
          <GateBlocked occupant={occupant} gateReturn={gateReturn} />
        ) : (
          <ActionForm
            action={makeItemLive}
            onSuccess={close}
            actions={<SubmitButton pendingLabel="Switching…">Make it live</SubmitButton>}
          >
            <input type="hidden" name="id" value={item.id} />
            {needsGates ? <GatesField /> : null}
            {occupant ? (
              <ResolutionFields currentId={occupant.id} currentTitle={occupant.title} today={today} />
            ) : (
              <p className="text-ink-2">Nothing else is live in this track, so it can go straight in.</p>
            )}
          </ActionForm>
        )}
      </Sheet>
      <Sheet open={open === "retire"} onClose={close} title={`Retire “${item.title}”`}>
        <RetireForm id={item.id} onDone={close} />
      </Sheet>
    </>
  );
}

function GatesField() {
  return (
    <Field
      label="Gates, written now while you're calm"
      htmlFor="gates"
      hint="Continue if… / Kill if… Measurable, and checked in six weeks."
    >
      <Textarea
        id="gates"
        name="gates"
        required
        rows={3}
        placeholder={"Continue if 3 people pay for the pilot.\nKill if nobody replies to 20 messages."}
      />
    </Field>
  );
}

function GateBlocked({ occupant, gateReturn }: { occupant: ItemRef; gateReturn?: string }) {
  return (
    <div className="flex flex-col gap-4">
      <p className="text-ink-2">
        &ldquo;{occupant.title}&rdquo; reached its six-week gate. Decide on it first (continue or kill), then the
        slot is yours to fill.
      </p>
      <Link href={gateHref(occupant.id, gateReturn)} className={buttonStyles.primary}>
        Do the gate review
      </Link>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Add an item to a track
// ---------------------------------------------------------------------------

export function AddItemButton({
  track,
  occupant,
  today,
  label,
  primary = false,
  autoOpen = false,
}: {
  track: TrackRef;
  occupant: Occupant;
  today: LocalDate;
  label?: string;
  primary?: boolean;
  autoOpen?: boolean;
}) {
  const [open, setOpen] = useState(autoOpen);
  // ?add=<track> (from Today's "Choose one") should open the sheet exactly once.
  // Remove it from the address as soon as it has, so later refreshes of /tracks
  // (after saving) can't pop another sheet open.
  useEffect(() => {
    if (autoOpen) window.history.replaceState(null, "", `/tracks#${track.id}`);
  }, [autoOpen, track.id]);
  // Default: live if the track is empty, parked if something is already live.
  const [status, setStatus] = useState<"live" | "parked">(occupant ? "parked" : "live");
  const close = () => setOpen(false);

  return (
    <>
      <Button variant={primary ? "primary" : "quiet"} className={primary ? "w-full" : "min-h-10 px-0 text-sm"} onClick={() => setOpen(true)}>
        {label ?? `+ Add to ${track.name}`}
      </Button>

      <Sheet open={open} onClose={close} title={`New item in ${track.name}`}>
        <ActionForm
          action={createItem}
          onSuccess={close}
          actions={
            status === "live" && occupant?.pastGate ? null : (
              <SubmitButton>{status === "live" ? "Add and make live" : "Add and park"}</SubmitButton>
            )
          }
        >
          <input type="hidden" name="track_id" value={track.id} />
          <Field label="Title" htmlFor="title">
            <Input id="title" name="title" required minLength={3} maxLength={120} data-autofocus />
          </Field>
          <Field label="Why this? (optional)" htmlFor="why">
            <Textarea id="why" name="why" rows={2} />
          </Field>
          {track.runs_bets && status === "live" ? <GatesField /> : null}

          <fieldset className="grid grid-cols-2 gap-2">
            <legend className="mb-1.5 text-sm font-medium text-ink-2">When?</legend>
            {(["live", "parked"] as const).map((s) => (
              <label
                key={s}
                className={cx(
                  "flex min-h-12 cursor-pointer items-center justify-center rounded-lg border text-[15px]",
                  status === s ? "border-ink-2 bg-paper-2 font-medium" : "border-rule text-ink-2",
                )}
              >
                <input type="radio" name="status" value={s} checked={status === s} onChange={() => setStatus(s)} className="sr-only" />
                {s === "live" ? "Live now" : "Park for later"}
              </label>
            ))}
          </fieldset>

          {status === "parked" ? (
            <>
              <Field label="Why later?" htmlFor="park_reason">
                <Textarea id="park_reason" name="park_reason" required rows={2} />
              </Field>
              <Field label="Look at it again on" htmlFor="review_on">
                <Input id="review_on" name="review_on" type="date" required min={addDays(today, 1)} defaultValue={addDays(today, DEFAULT_PARK_DAYS)} />
              </Field>
            </>
          ) : occupant?.pastGate ? (
            <GateBlocked occupant={occupant} />
          ) : occupant ? (
            <ResolutionFields currentId={occupant.id} currentTitle={occupant.title} today={today} />
          ) : null}
        </ActionForm>
      </Sheet>
    </>
  );
}
