/**
 * Gathering one week's facts for the partner email (spec §9.6).
 *
 * Used by the scheduler (service role, for any user) and by Settings' "send a
 * test" button (as you, through RLS). Both pass a Supabase client, and the
 * queries filter by user_id explicitly, because the service role sees every
 * user's rows.
 */
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { buildPartnerEmail, type PartnerEmailInput } from "./email";
import { choosePartnerEmailBody } from "./review/copilot";
import { addDays, zonedToUtc, type LocalDate } from "./time";

type Db = SupabaseClient<Database>;

/** The weekly email goes out at or after this local time on review day (spec §7.2 step 4). */
export const PARTNER_EMAIL_TIME = "21:00";

export async function composePartnerEmail(
  db: Db,
  user: { user_id: string; timezone: string; display_name: string | null },
  weekStart: LocalDate,
): Promise<{ subject: string; text: string }> {
  const tz = user.timezone;
  const weekFrom = zonedToUtc(weekStart, "00:00", tz).toISOString();
  const weekTo = zonedToUtc(addDays(weekStart, 7), "00:00", tz).toISOString();
  const nextWeekTo = zonedToUtc(addDays(weekStart, 14), "00:00", tz).toISOString();

  const [review, entries, live, plans, gates] = await Promise.all([
    db.from("reviews").select("id, completed_at").eq("user_id", user.user_id).eq("week_start", weekStart).maybeSingle(),
    db
      .from("log_entries")
      .select("entry_date, moved_forward")
      .eq("user_id", user.user_id)
      .gte("entry_date", weekStart)
      .lte("entry_date", addDays(weekStart, 6)),
    db.from("items").select("track_id, title, cycle_ends_on").eq("user_id", user.user_id).eq("status", "live"),
    // "Next week" = the Monday-to-Sunday after the week being summarised.
    db
      .from("plans")
      .select("trigger_at, trigger_place, action")
      .eq("user_id", user.user_id)
      .gte("trigger_at", weekTo)
      .lt("trigger_at", nextWeekTo),
    // Gate decisions made this week (the item's updated_at moved when it was decided).
    db
      .from("items")
      .select("title, gate_decision, gate_note")
      .eq("user_id", user.user_id)
      .not("gate_decision", "is", null)
      .gte("updated_at", weekFrom)
      .lt("updated_at", weekTo),
  ]);
  const { data: tracks } = await db
    .from("tracks")
    .select("id, name, runs_bets")
    .eq("user_id", user.user_id)
    .eq("status", "active")
    .order("position");
  const liveItems = live.data ?? [];

  const input: PartnerEmailInput = {
    ownerName: user.display_name,
    weekStart,
    timeZone: tz,
    reviewCompleted: Boolean(review.data?.completed_at),
    entries: entries.data ?? [],
    tracks: (tracks ?? []).map((t) => {
      const item = liveItems.find((i) => i.track_id === t.id);
      return { name: t.name, live: item ? { title: item.title, cycle_ends_on: t.runs_bets ? item.cycle_ends_on : null } : null };
    }),
    nextWeekPlans: plans.data ?? [],
    gateDecisions: (gates.data ?? []).filter(
      (g): g is { title: string; gate_decision: "continue" | "kill"; gate_note: string | null } =>
        g.gate_decision === "continue" || g.gate_decision === "kill",
    ),
  };
  const template = buildPartnerEmail(input);

  // v2 §8.3: a completed review with an edited copilot email sends that text instead.
  let editedEmail: string | null = null;
  if (review.data?.completed_at) {
    const { data: drafts } = await db
      .from("ai_drafts")
      .select("content")
      .eq("user_id", user.user_id)
      .eq("kind", "review")
      .eq("ref_id", review.data.id)
      .is("dismissed_at", null)
      .order("created_at", { ascending: false })
      .limit(5);
    // The newest draft that has the key decides: an emptied box (null) means the standard summary.
    const latest = (drafts ?? []).map((d) => d.content as Record<string, unknown> | null).find((c) => c != null && "partner_email_final" in c);
    editedEmail = typeof latest?.partner_email_final === "string" ? latest.partner_email_final : null;
  }
  return { subject: template.subject, text: choosePartnerEmailBody(template.text, { completed: Boolean(review.data?.completed_at), editedEmail }) };
}
