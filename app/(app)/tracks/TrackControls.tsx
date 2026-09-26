"use client";
/**
 * Track buttons on /tracks (v2 §4.1): add (with the "archive one first" picker
 * when you're at your limit), edit (name, description, 6-week bets), reorder
 * with up/down, archive (needs a reason; parks the live item) and restore.
 */
import { useState } from "react";
import { archiveTrack, createTrack, moveTrack, restoreTrack, updateTrack } from "@/lib/actions/tracks";
import { ActionForm } from "@/components/ActionForm";
import { Sheet } from "@/components/Sheet";
import { SubmitButton } from "@/components/SubmitButton";
import { Button, Field, Input, Select, Textarea, cx } from "@/components/ui";

export type TrackSummary = {
  id: string;
  name: string;
  description: string | null;
  runs_bets: boolean;
  /** The live item, if any, and whether it already has gates. */
  live: { title: string; hasGates: boolean } | null;
};

function BetsToggle({ defaultChecked, onChange }: { defaultChecked: boolean; onChange?: (on: boolean) => void }) {
  return (
    <label className="flex min-h-12 cursor-pointer items-start gap-3 rounded-lg border border-rule px-4 py-3">
      <input
        type="checkbox"
        name="runs_bets"
        defaultChecked={defaultChecked}
        onChange={(e) => onChange?.(e.target.checked)}
        className="mt-1 accent-[var(--accent)]"
      />
      <span>
        <span className="block font-medium">Runs 6-week bets</span>
        <span className="block text-sm text-ink-2">Each live item gets gates on day one and a continue/kill review after six weeks.</span>
      </span>
    </label>
  );
}

export function AddTrackButton({ atCap, cap, active }: { atCap: boolean; cap: number; active: { id: string; name: string }[] }) {
  const [open, setOpen] = useState(false);
  const [archiveId, setArchiveId] = useState("");
  const close = () => setOpen(false);
  return (
    <>
      <Button variant="secondary" className="w-full" onClick={() => setOpen(true)}>
        + Add a track
      </Button>
      <Sheet open={open} onClose={close} title="New track">
        <ActionForm
          action={createTrack}
          onSuccess={close}
          actions={atCap && !archiveId ? null : <SubmitButton>{atCap ? "Archive it and add the track" : "Add track"}</SubmitButton>}
        >
          {atCap ? (
            <div className="flex flex-col gap-3 rounded-lg border border-accent/35 bg-accent/5 px-4 py-3">
              <p className="text-[15px] leading-relaxed">
                You have {cap} active tracks, your limit. Archive one first (its live item is parked for 30 days), or raise the limit in
                Settings.
              </p>
              <Field label="Archive" htmlFor="archive_id">
                <Select id="archive_id" name="archive_id" value={archiveId} onChange={(e) => setArchiveId(e.target.value)} required>
                  <option value="">Choose a track…</option>
                  {active.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </Select>
              </Field>
              {archiveId ? (
                <Field label="Why archive it?" htmlFor="archive_reason">
                  <Textarea id="archive_reason" name="archive_reason" required rows={2} />
                </Field>
              ) : null}
            </div>
          ) : null}
          <Field label="Name" htmlFor="name">
            <Input id="name" name="name" required minLength={2} maxLength={40} data-autofocus />
          </Field>
          <Field label="Description (optional)" htmlFor="description">
            <Input id="description" name="description" maxLength={200} />
          </Field>
          <BetsToggle defaultChecked={false} />
        </ActionForm>
      </Sheet>
    </>
  );
}

export function TrackMenu({ track, first, last }: { track: TrackSummary; first: boolean; last: boolean }) {
  const [open, setOpen] = useState<"edit" | "archive" | null>(null);
  const [bets, setBets] = useState(track.runs_bets);
  // A closing dialog fires its close event a moment later; only let each sheet
  // close itself, or opening "archive" from "edit" would be undone at once.
  const closeIf = (which: "edit" | "archive") => () => {
    setOpen((current) => (current === which ? null : current));
    setBets(track.runs_bets);
  };
  const close = () => {
    setOpen(null);
    setBets(track.runs_bets);
  };
  const needsGates = bets && !track.runs_bets && track.live !== null && !track.live.hasGates;

  return (
    <div className="flex shrink-0 items-center">
      <MoveButton id={track.id} direction="up" disabled={first} label={`Move ${track.name} up`} />
      <MoveButton id={track.id} direction="down" disabled={last} label={`Move ${track.name} down`} />
      <Button variant="quiet" className="min-h-11 px-3 text-sm" onClick={() => setOpen("edit")}>
        Edit
      </Button>

      <Sheet open={open === "edit"} onClose={closeIf("edit")} title={`Edit “${track.name}”`}>
        <ActionForm action={updateTrack} onSuccess={close} actions={<SubmitButton>Save</SubmitButton>}>
          <input type="hidden" name="id" value={track.id} />
          <Field label="Name" htmlFor="name">
            <Input id="name" name="name" required minLength={2} maxLength={40} defaultValue={track.name} />
          </Field>
          <Field label="Description (optional)" htmlFor="description">
            <Input id="description" name="description" maxLength={200} defaultValue={track.description ?? ""} />
          </Field>
          <BetsToggle defaultChecked={track.runs_bets} onChange={setBets} />
          {needsGates ? (
            <Field
              label={`Gates for “${track.live!.title}”`}
              htmlFor="gates"
              hint="It becomes a 6-week bet today. Continue if… / Kill if…"
            >
              <Textarea id="gates" name="gates" required rows={3} />
            </Field>
          ) : null}
        </ActionForm>
        <div className="mt-6 border-t border-rule pt-4">
          <Button variant="quiet" className="px-0 text-sm" onClick={() => setOpen("archive")}>
            Archive this track…
          </Button>
        </div>
      </Sheet>

      <Sheet open={open === "archive"} onClose={closeIf("archive")} title={`Archive “${track.name}”`}>
        <ActionForm action={archiveTrack} onSuccess={close} actions={<SubmitButton>Archive track</SubmitButton>}>
          <input type="hidden" name="id" value={track.id} />
          <p className="text-[15px] leading-relaxed text-ink-2">
            {track.live
              ? `“${track.live.title}” is parked with the reason “track archived”, to look at again in 30 days. `
              : ""}
            Nothing is deleted, and you can restore the track later.
          </p>
          <Field label="Why archive it?" htmlFor="archive_reason" hint="One line is enough.">
            <Textarea id="archive_reason" name="archive_reason" required rows={2} data-autofocus />
          </Field>
        </ActionForm>
      </Sheet>
    </div>
  );
}

function MoveButton({ id, direction, disabled, label }: { id: string; direction: "up" | "down"; disabled: boolean; label: string }) {
  return (
    <ActionForm action={moveTrack} className="contents" actions={
      <button
        type="submit"
        disabled={disabled}
        aria-label={label}
        className={cx("min-h-11 min-w-11 text-ink-2 disabled:opacity-25", disabled && "pointer-events-none")}
      >
        {direction === "up" ? "↑" : "↓"}
      </button>
    }>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="direction" value={direction} />
    </ActionForm>
  );
}

export function RestoreTrackButton({ id }: { id: string }) {
  return (
    <ActionForm
      action={restoreTrack}
      className="flex max-w-[55%] flex-col items-end gap-1"
      actions={
        <SubmitButton variant="secondary" className="min-h-10 px-4 text-sm" pendingLabel="…">
          Restore
        </SubmitButton>
      }
    >
      <input type="hidden" name="id" value={id} />
    </ActionForm>
  );
}
