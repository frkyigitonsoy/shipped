/**
 * /capture/[id] (v2 §6.4): what a capture proposed, one card each.
 * Accept, Edit then accept, or Discard; or Accept all. Nothing is written
 * until you accept (principle 1), and accepting uses the normal rules.
 */
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { formatInstant, localDate } from "@/lib/time";
import { loadActiveTracks } from "@/lib/tracks";
import { getViewer } from "@/lib/viewer";
import { AcceptAll, ProposalCard, type CardContext, type ProposalView } from "./ProposalCard";

export const metadata: Metadata = { title: "Review capture" };

export default async function CaptureReviewPage({ params, searchParams }: PageProps<"/capture/[id]">) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const viewer = await getViewer();
  const { supabase, tz, today, settings } = viewer;
  const query = await searchParams;
  const dropped = Number(query.dropped) || 0;
  const notice = typeof query.notice === "string" ? query.notice.slice(0, 200) : null;

  const [{ data: capture }, { data: proposals }, tracks, { data: items }] = await Promise.all([
    supabase.from("captures").select("id, source, mode, transcript, created_at").eq("id", id).maybeSingle(),
    supabase.from("proposals").select("id, kind, payload, quote, status").eq("capture_id", id).order("created_at"),
    loadActiveTracks(viewer),
    supabase.from("items").select("id, title, status, track_id").in("status", ["live", "parked"]),
  ]);
  // Only the steps and plans these proposals mention.
  const ref = (key: string) =>
    (proposals ?? []).map((p) => (p.payload as Record<string, unknown> | null)?.[key]).filter((v): v is string => typeof v === "string");
  const [{ data: steps }, { data: plans }] = await Promise.all([
    ref("step_id").length ? supabase.from("steps").select("id, text").in("id", ref("step_id")) : Promise.resolve({ data: [] as { id: string; text: string }[] }),
    ref("plan_id").length
      ? supabase.from("plans").select("id, action, trigger_at").in("id", ref("plan_id"))
      : Promise.resolve({ data: [] as { id: string; action: string; trigger_at: string }[] }),
  ]);
  if (!capture) notFound();

  const ctx: CardContext = {
    today,
    tz,
    morningTime: settings.morning_time.slice(0, 5),
    tracks: tracks.map((t) => {
      const live = (items ?? []).find((i) => i.track_id === t.id && i.status === "live");
      return { id: t.id, name: t.name, runs_bets: t.runs_bets, occupant: live ? { id: live.id, title: live.title } : null };
    }),
    itemTitles: Object.fromEntries((items ?? []).map((i) => [i.id, i.title])),
    stepTexts: Object.fromEntries((steps ?? []).map((s) => [s.id, s.text])),
    planTexts: Object.fromEntries(
      (plans ?? []).map((p) => [p.id, `${formatInstant(p.trigger_at, tz, "EEE HH:mm")} · ${p.action}`]),
    ),
  };
  const all = (proposals ?? []) as ProposalView[];
  const pending = all.filter((p) => p.status === "pending");
  const resolved = all.filter((p) => p.status !== "pending");

  return (
    <>
      <Link href="/" className="inline-flex min-h-11 items-center text-sm text-ink-2">
        ‹ Today
      </Link>
      <header className="pb-4 pt-2">
        <p className="text-sm text-ink-3">
          {capture.source === "voice" ? "Voice" : "Typed"} · {formatInstant(capture.created_at, tz, localDate(new Date(capture.created_at), tz) === today ? "HH:mm" : "EEE d MMM, HH:mm")}
        </p>
        <h1 className="font-serif text-[30px] leading-tight">
          {pending.length === 0 ? "Nothing waiting" : pending.length === 1 ? "1 suggestion" : `${pending.length} suggestions`}
        </h1>
      </header>

      <details className="mb-5 rounded-lg border border-rule px-4 py-2" open={all.length === 0}>
        <summary className="flex min-h-10 cursor-pointer items-center text-sm text-ink-2">What you said</summary>
        <p className="whitespace-pre-line pb-2 pt-1 leading-relaxed">{capture.transcript}</p>
      </details>

      {notice ? <p className="mb-4 rounded-lg border border-rule bg-paper-2 px-4 py-3 text-[15px]">{notice}</p> : null}
      {dropped > 0 ? (
        <p className="mb-4 text-sm text-ink-2">
          Couldn&apos;t place {dropped} {dropped === 1 ? "thing" : "things"}. Check the transcript.
        </p>
      ) : null}
      {all.length === 0 && !notice ? (
        <p className="mb-4 text-ink-2">
          Nothing to file from this one. <Link href="/log" className="underline underline-offset-4">Write it in the log</Link> if it matters.
        </p>
      ) : null}

      {all.length > 1 ? <AcceptAll captureId={capture.id} showButton={pending.length > 1} /> : null}

      <div className="flex flex-col gap-3">
        {pending.map((p) => (
          <ProposalCard key={p.id} proposal={p} ctx={ctx} />
        ))}
      </div>

      {resolved.length > 0 ? (
        <section className="mt-8 border-t border-rule pt-4">
          <h2 className="mb-2 text-sm font-medium text-ink-2">Handled</h2>
          <ul className="flex flex-col gap-2">
            {resolved.map((p) => (
              <li key={p.id} className="flex items-baseline justify-between gap-3 text-sm">
                <span className="text-ink-2">{p.quote}</span>
                <span className="shrink-0 text-ink-3">
                  {p.status === "rejected" ? "discarded" : p.status === "expired" ? "expired" : p.status === "edited" ? "edited, added" : "added"}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}
