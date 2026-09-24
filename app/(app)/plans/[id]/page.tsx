/**
 * /plans/[id]: one if-then plan, opened from its notification (spec §7.1:
 * "Tap opens the plan with a Start 10 minutes button").
 */
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { EditPlanButton, PlanRowActions } from "@/components/PlanControls";
import { planSentence, TIMER_MINUTES } from "@/lib/schedule";
import { formatInstant, localDate, localTime } from "@/lib/time";
import { getViewer } from "@/lib/viewer";
import { PlanTimer } from "./PlanTimer";

export const metadata: Metadata = { title: "Plan" };

export default async function PlanPage({ params }: PageProps<"/plans/[id]">) {
  const { id } = await params;
  const { supabase, tz, now, today } = await getViewer();

  // A malformed id would make Postgres complain about the uuid; treat it as "not found".
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();

  const [{ data: plan }, { data: timer }, { data: items }] = await Promise.all([
    supabase.from("plans").select("id, user_id, trigger_at, trigger_place, action, done_at, item_id, items(title)").eq("id", id).maybeSingle(),
    // Is a 10-minute timer for this plan still running? Its reminder row tells us.
    supabase
      .from("notifications")
      .select("fire_at")
      .like("dedupe_key", `stuck_timer:${id}:%`)
      .gt("fire_at", now.toISOString())
      .order("fire_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase.from("items").select("id, title").eq("status", "live"),
  ]);
  if (!plan) notFound();

  const activeStartedAt = timer ? new Date(new Date(timer.fire_at).getTime() - TIMER_MINUTES * 60_000).toISOString() : null;

  return (
    <>
      <Link href="/" className="inline-flex min-h-11 items-center text-sm text-ink-2">
        ‹ Today
      </Link>
      <header className="pb-6 pt-2">
        <p className="text-sm text-ink-3">
          {formatInstant(plan.trigger_at, tz, "EEEE d MMMM, HH:mm")}
          {plan.items ? ` · ${plan.items.title}` : ""}
        </p>
        <h1 className="mt-2 font-serif text-[28px] leading-snug">{planSentence(plan, tz)}</h1>
      </header>

      {plan.done_at ? (
        <p className="text-calm">Done. It counts.</p>
      ) : (
        <div className="flex flex-col gap-6">
          <PlanTimer planId={plan.id} action={plan.action} activeStartedAt={activeStartedAt} />
          <div className="flex flex-col gap-2 border-t border-rule pt-4">
            <PlanRowActions planId={plan.id} done={false} showStart={false} />
            <EditPlanButton
              defaults={{
                id: plan.id,
                date: localDate(new Date(plan.trigger_at), tz),
                time: localTime(new Date(plan.trigger_at), tz),
                trigger_place: plan.trigger_place,
                action: plan.action,
                item_id: plan.item_id,
              }}
              items={items ?? []}
              today={today}
            />
          </div>
        </div>
      )}
    </>
  );
}
