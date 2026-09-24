/**
 * /tracks (spec §9.2): each track's live item, what's parked there (with its
 * reason and review date), and, folded away, what's been retired or finished.
 *
 * A Server Component: it reads the items (as you, through RLS) and passes
 * plain data to the small interactive pieces in ItemControls.tsx.
 */
import type { Metadata } from "next";
import { PageHeader } from "@/components/ui";
import { TRACK_DESCRIPTIONS, TRACK_LABELS, TRACKS, isPastGate, liveItemIn, type Track } from "@/lib/rules";
import { daysBetween, formatLocalDate } from "@/lib/time";
import { getViewer } from "@/lib/viewer";
import { AddItemButton, LiveItemActions, ParkedItemActions, type Occupant } from "./ItemControls";

export const metadata: Metadata = { title: "Tracks" };

export default async function TracksPage({ searchParams }: PageProps<"/tracks">) {
  const { supabase, today } = await getViewer();
  const params = await searchParams;
  // Today's "Choose one" links here with ?add=<track> to open the add form straight away.
  const addTo = TRACKS.find((t) => t === params.add);

  const { data } = await supabase
    .from("items")
    .select("id, track, status, title, why, gates, park_reason, review_on, lesson, cycle_ends_on, gate_decision, updated_at")
    .order("updated_at", { ascending: false });
  const items = data ?? [];

  const occupantOf = (track: Track): Occupant => {
    const live = liveItemIn(items, track);
    return live ? { id: live.id, title: live.title, pastGate: isPastGate(live, today) } : null;
  };

  const retired = items.filter((i) => i.status === "retired");
  const done = items.filter((i) => i.status === "done");

  return (
    <>
      <PageHeader title="Tracks" subtitle="One live item each. Everything else waits with a date." />

      {TRACKS.map((track) => {
        const live = liveItemIn(items, track);
        const occupant = occupantOf(track);
        // Soonest review first: the ones that need you are on top.
        const parked = items
          .filter((i) => i.track === track && i.status === "parked")
          .sort((a, b) => (a.review_on ?? "").localeCompare(b.review_on ?? ""));

        return (
          <section key={track} id={track} className="border-t border-rule pb-8 pt-5">
            <div className="mb-4">
              <h2 className="text-[15px] font-semibold">{TRACK_LABELS[track]}</h2>
              <p className="text-sm text-ink-3">{TRACK_DESCRIPTIONS[track]}</p>
            </div>

            {live ? (
              <article className="mb-5 flex flex-col gap-3">
                <div>
                  <p className="font-serif text-2xl leading-snug">{live.title}</p>
                  {live.why ? <p className="mt-1 text-ink-2">{live.why}</p> : null}
                </div>
                {track === "build" && live.cycle_ends_on ? (
                  <GateLine cycleEndsOn={live.cycle_ends_on} today={today} gates={live.gates} />
                ) : null}
                <LiveItemActions item={{ id: live.id, title: live.title }} today={today} pastGate={isPastGate(live, today)} />
              </article>
            ) : (
              <div className="mb-5">
                <p className="mb-3 text-ink-2">Nothing live here yet.</p>
                <AddItemButton track={track} occupant={null} today={today} label="Choose one" primary autoOpen={addTo === track} />
              </div>
            )}

            {parked.length > 0 ? (
              <ul className="mb-3 flex flex-col divide-y divide-rule border-y border-rule">
                {parked.map((item) => {
                  const due = item.review_on != null && item.review_on <= today;
                  return (
                    <li key={item.id} className="flex flex-col gap-2 py-3">
                      <div className="flex items-baseline justify-between gap-3">
                        <p className="font-medium">{item.title}</p>
                        <p className={due ? "shrink-0 text-sm font-medium text-accent" : "shrink-0 text-sm text-ink-3"}>
                          {due ? "Up for review" : `Review ${formatLocalDate(item.review_on!, "d MMM")}`}
                        </p>
                      </div>
                      {item.park_reason ? <p className="text-sm text-ink-2">{item.park_reason}</p> : null}
                      <ParkedItemActions item={{ id: item.id, title: item.title }} occupant={occupant} today={today} due={due} reason={item.park_reason} />
                    </li>
                  );
                })}
              </ul>
            ) : null}

            {live ? <AddItemButton track={track} occupant={occupant} today={today} /> : null}
          </section>
        );
      })}

      <FoldedList title="Retired" empty="Nothing retired yet." items={retired.map((i) => ({ id: i.id, title: i.title, note: i.lesson }))} />
      <FoldedList title="Done" empty="Nothing marked done yet." items={done.map((i) => ({ id: i.id, title: i.title, note: null }))} />
    </>
  );
}

function GateLine({ cycleEndsOn, today, gates }: { cycleEndsOn: string; today: string; gates: string | null }) {
  const days = daysBetween(today, cycleEndsOn);
  return (
    <details className="text-sm text-ink-2">
      <summary className="-my-3 cursor-pointer list-none py-3">
        {days > 0 ? (
          <>
            Gate on {formatLocalDate(cycleEndsOn)} · <span className="tabular">{days}</span> {days === 1 ? "day" : "days"} to go ·{" "}
            <span className="underline underline-offset-2">see gates</span>
          </>
        ) : (
          <span className="font-medium text-accent">Gate review due</span>
        )}
      </summary>
      {gates ? <p className="mt-2 whitespace-pre-line rounded-lg bg-paper-2 px-3 py-2 text-ink">{gates}</p> : null}
    </details>
  );
}

function FoldedList({ title, empty, items }: { title: string; empty: string; items: { id: string; title: string; note: string | null }[] }) {
  return (
    <details className="border-t border-rule py-4">
      <summary className="flex min-h-11 cursor-pointer items-center justify-between text-[15px] font-semibold">
        {title}
        <span className="tabular text-sm font-normal text-ink-3">{items.length}</span>
      </summary>
      {items.length === 0 ? (
        <p className="pt-2 text-sm text-ink-3">{empty}</p>
      ) : (
        <ul className="flex flex-col gap-3 pt-2">
          {items.map((i) => (
            <li key={i.id}>
              <p className="font-medium">{i.title}</p>
              {i.note ? <p className="text-sm text-ink-2">Lesson: {i.note}</p> : null}
            </li>
          ))}
        </ul>
      )}
    </details>
  );
}
