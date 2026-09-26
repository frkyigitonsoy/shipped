/**
 * /tracks (v2 §4.1): your active tracks in order. Each shows its live item, the
 * item's next step, and what's parked there (folded away). Tracks can be
 * added (up to your limit), edited, reordered and archived; archived ones wait
 * at the bottom and can be restored.
 *
 * A Server Component: it reads tracks and items (as you, through RLS) and
 * passes plain data to the small interactive pieces in ItemControls.tsx and
 * TrackControls.tsx.
 */
import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/ui";
import { isPastGate, liveItemIn } from "@/lib/rules";
import { daysBetween, formatInstant, formatLocalDate } from "@/lib/time";
import { loadNextSteps, loadTracks } from "@/lib/tracks";
import { getViewer } from "@/lib/viewer";
import { AddItemButton, LiveItemActions, ParkedItemActions, type Occupant } from "./ItemControls";
import { AddTrackButton, RestoreTrackButton, TrackMenu } from "./TrackControls";

export const metadata: Metadata = { title: "Tracks" };

export default async function TracksPage({ searchParams }: PageProps<"/tracks">) {
  const viewer = await getViewer();
  const { supabase, today, tz, settings } = viewer;
  const params = await searchParams;

  const [tracks, { data }] = await Promise.all([
    loadTracks(viewer),
    supabase
      .from("items")
      .select("id, track_id, status, title, why, gates, park_reason, review_on, lesson, cycle_ends_on, gate_decision, updated_at")
      .order("updated_at", { ascending: false }),
  ]);
  const active = tracks.filter((t) => t.status === "active");
  const archived = tracks.filter((t) => t.status === "archived");
  const betsById = new Map(tracks.map((t) => [t.id, t.runs_bets]));
  const items = (data ?? []).map((i) => ({ ...i, runs_bets: betsById.get(i.track_id) ?? false }));
  const nextSteps = await loadNextSteps(viewer, items.filter((i) => i.status === "live").map((i) => i.id));
  // Today's "Choose one" links here with ?add=<track id> to open the add form straight away.
  const addTo = active.find((t) => t.id === params.add)?.id;
  const atCap = active.length >= settings.max_active_tracks;

  const retired = items.filter((i) => i.status === "retired");
  const done = items.filter((i) => i.status === "done");

  return (
    <>
      <PageHeader title="Tracks" subtitle="One live item each. Everything else waits with a date." />

      {active.map((track, index) => {
        const live = liveItemIn(items, track.id);
        const occupant: Occupant = live ? { id: live.id, title: live.title, pastGate: isPastGate(live, today) } : null;
        const step = live ? nextSteps.get(live.id) : undefined;
        // Soonest review first: the ones that need you are on top.
        const parked = items
          .filter((i) => i.track_id === track.id && i.status === "parked")
          .sort((a, b) => (a.review_on ?? "").localeCompare(b.review_on ?? ""));
        const trackRef = { id: track.id, name: track.name, runs_bets: track.runs_bets };

        return (
          <section key={track.id} id={track.id} className="border-t border-rule pb-8 pt-3">
            <div className="mb-4 flex items-start justify-between gap-2">
              <div className="pt-2">
                <h2 className="text-[15px] font-semibold">{track.name}</h2>
                <p className="text-sm text-ink-3">
                  {track.description}
                  {track.runs_bets ? <>{track.description ? " · " : ""}6-week bets</> : null}
                </p>
              </div>
              <TrackMenu
                track={{
                  id: track.id,
                  name: track.name,
                  description: track.description,
                  runs_bets: track.runs_bets,
                  live: live ? { title: live.title, hasGates: Boolean(live.gates?.trim()) } : null,
                }}
                first={index === 0}
                last={index === active.length - 1}
              />
            </div>

            {live ? (
              <article className="mb-5 flex flex-col gap-3">
                <div>
                  <Link href={`/items/${live.id}`} className="font-serif text-2xl leading-snug underline-offset-4 active:underline">
                    {live.title}
                  </Link>
                  {live.why ? <p className="mt-1 text-ink-2">{live.why}</p> : null}
                  <p className="mt-2 text-[15px] text-ink-2">
                    {step?.next ? (
                      <>
                        Next: {step.next.text}
                        {step.more > 0 ? <span className="text-ink-3"> · +{step.more} more</span> : null}
                      </>
                    ) : (
                      <Link href={`/items/${live.id}`} className="text-ink-3 underline underline-offset-4">
                        Add the next step
                      </Link>
                    )}
                  </p>
                </div>
                {track.runs_bets && live.cycle_ends_on ? (
                  <GateLine cycleEndsOn={live.cycle_ends_on} today={today} gates={live.gates} />
                ) : null}
                <LiveItemActions item={{ id: live.id, title: live.title }} today={today} pastGate={isPastGate(live, today)} />
              </article>
            ) : (
              <div className="mb-5">
                <p className="mb-3 text-ink-2">Nothing live here yet.</p>
                <AddItemButton track={trackRef} occupant={null} today={today} label="Choose one" primary autoOpen={addTo === track.id} />
              </div>
            )}

            {parked.length > 0 ? (
              <details className="mb-3 border-y border-rule">
                <summary className="flex min-h-11 cursor-pointer items-center justify-between text-sm text-ink-2">
                  Parked
                  <span className="tabular text-ink-3">{parked.length}</span>
                </summary>
                <ul className="flex flex-col divide-y divide-rule">
                  {parked.map((item) => {
                    const due = item.review_on != null && item.review_on <= today;
                    return (
                      <li key={item.id} className="flex flex-col gap-2 py-3">
                        <div className="flex items-baseline justify-between gap-3">
                          <Link href={`/items/${item.id}`} className="font-medium">
                            {item.title}
                          </Link>
                          <p className={due ? "shrink-0 text-sm font-medium text-accent" : "shrink-0 text-sm text-ink-3"}>
                            {due ? "Up for review" : `Review ${formatLocalDate(item.review_on!, "d MMM")}`}
                          </p>
                        </div>
                        {item.park_reason ? <p className="text-sm text-ink-2">{item.park_reason}</p> : null}
                        <ParkedItemActions
                          item={{ id: item.id, title: item.title }}
                          occupant={occupant}
                          today={today}
                          due={due}
                          reason={item.park_reason}
                          needsGates={track.runs_bets && !item.gates?.trim()}
                        />
                      </li>
                    );
                  })}
                </ul>
              </details>
            ) : null}

            {live ? <AddItemButton track={trackRef} occupant={occupant} today={today} /> : null}
          </section>
        );
      })}

      <div className="border-t border-rule py-6">
        <AddTrackButton atCap={atCap} cap={settings.max_active_tracks} active={active.map((t) => ({ id: t.id, name: t.name }))} />
        <p className="mt-2 text-center text-sm text-ink-3">
          <span className="tabular">{active.length}</span> of <span className="tabular">{settings.max_active_tracks}</span> active tracks
        </p>
      </div>

      {archived.length > 0 ? (
        <details className="border-t border-rule py-4">
          <summary className="flex min-h-11 cursor-pointer items-center justify-between text-[15px] font-semibold">
            Archived tracks
            <span className="tabular text-sm font-normal text-ink-3">{archived.length}</span>
          </summary>
          <ul className="flex flex-col gap-4 pt-2">
            {archived.map((t) => {
              const waiting = items.filter((i) => i.track_id === t.id && i.status === "parked");
              return (
                <li key={t.id} className="flex flex-col gap-3">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="font-medium">{t.name}</p>
                      <p className="text-sm text-ink-2">
                        {t.archive_reason}
                        {t.archived_at ? <span className="text-ink-3"> · {formatInstant(t.archived_at, tz, "d MMM yyyy")}</span> : null}
                      </p>
                    </div>
                    <RestoreTrackButton id={t.id} />
                  </div>
                  {waiting.length > 0 ? (
                    <ul className="flex flex-col gap-3 border-l border-rule pl-3">
                      {waiting.map((item) => (
                        <li key={item.id} className="flex flex-col gap-2">
                          <p className="text-[15px]">
                            {item.title}
                            {item.review_on ? <span className="text-sm text-ink-3"> · review {formatLocalDate(item.review_on, "d MMM")}</span> : null}
                          </p>
                          <ParkedItemActions
                            item={{ id: item.id, title: item.title }}
                            occupant={null}
                            today={today}
                            due={item.review_on != null && item.review_on <= today}
                            reason={item.park_reason}
                          />
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </details>
      ) : null}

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
              <Link href={`/items/${i.id}`} className="font-medium">
                {i.title}
              </Link>
              {i.note ? <p className="text-sm text-ink-2">Lesson: {i.note}</p> : null}
            </li>
          ))}
        </ul>
      )}
    </details>
  );
}
