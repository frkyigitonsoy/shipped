/**
 * /tracks/[id]/gate: the gate review of a 6-week bet (spec §9.2).
 * Shows the gates you wrote on day one, then asks: continue or kill?
 */
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { BET_CYCLE_DAYS, isPastGate } from "@/lib/rules";
import { addDays, daysBetween, formatLocalDate } from "@/lib/time";
import { safeNext } from "@/lib/safe-next";
import { getViewer } from "@/lib/viewer";
import { GateForm } from "./GateForm";

export const metadata: Metadata = { title: "Gate review" };

export default async function GatePage({ params, searchParams }: PageProps<"/tracks/[id]/gate">) {
  const { id } = await params;
  // Opened from the weekly review? Go back there afterwards, not to /tracks.
  const { back: rawBack } = await searchParams;
  const back = typeof rawBack === "string" && rawBack.startsWith("/review") ? safeNext(rawBack) : "/tracks";
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const { supabase, today } = await getViewer();

  const { data: item } = await supabase
    .from("items")
    .select("id, track_id, status, title, why, gates, cycle_ends_on, gate_decision, gate_note, tracks(runs_bets)")
    .eq("id", id)
    .maybeSingle();
  if (!item || !item.tracks?.runs_bets) notFound();

  const due = isPastGate({ ...item, runs_bets: true }, today);
  const started = item.cycle_ends_on ? addDays(item.cycle_ends_on, -BET_CYCLE_DAYS) : null;

  return (
    <>
      <Link href={back} className="inline-flex min-h-11 items-center text-sm text-ink-2">
        {back === "/tracks" ? "‹ Tracks" : "‹ Review"}
      </Link>
      <header className="pb-6 pt-2">
        <p className="text-sm text-ink-3">Gate review</p>
        <h1 className="font-serif text-[30px] leading-tight">{item.title}</h1>
        {started && item.cycle_ends_on ? (
          <p className="mt-1 text-ink-2">
            Bet from {formatLocalDate(started, "d MMM")} to {formatLocalDate(item.cycle_ends_on, "d MMM")}
            {due ? " · the gate is today or past" : ` · ${daysBetween(today, item.cycle_ends_on)} days before the gate`}
          </p>
        ) : null}
      </header>

      <section className="mb-8 rounded-lg border border-rule px-4 py-4">
        <h2 className="mb-2 text-sm font-medium text-ink-2">The gates you wrote on day one</h2>
        <p className="whitespace-pre-line text-[17px] leading-relaxed">{item.gates}</p>
        {item.gate_decision === "continue" && item.gate_note ? (
          <p className="mt-3 text-sm text-ink-3">Last gate: continued. &ldquo;{item.gate_note}&rdquo;</p>
        ) : null}
      </section>

      {item.status === "live" ? (
        <GateForm itemId={item.id} returnTo={back} />
      ) : (
        <p className="text-ink-2">This bet isn&apos;t live any more, so there&apos;s no gate to decide.</p>
      )}
    </>
  );
}
