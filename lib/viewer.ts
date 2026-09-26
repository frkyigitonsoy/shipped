/**
 * "Who is asking, and what is *their* today?"
 *
 * Almost every page and server action needs the same four things: a database
 * client acting as the user, the user's id, their settings, and today's date
 * *in their time zone* (ADR 0009). This file computes them once, the same way
 * everywhere, so no screen accidentally uses the server's clock or zone.
 */
import "server-only";
import { redirect } from "next/navigation";
import { createClient, getUserId } from "@/lib/supabase/server";
import type { Database } from "@/lib/supabase/database.types";
import { DEFAULT_TIMEZONE, localDate, type LocalDate } from "@/lib/time";

export type Settings = Database["public"]["Tables"]["settings"]["Row"];
export type Supabase = Awaited<ReturnType<typeof createClient>>;

export type Viewer = {
  supabase: Supabase;
  userId: string;
  settings: Settings;
  tz: string;
  now: Date;
  today: LocalDate;
};

/** Defaults matching the database, used if the settings row is somehow missing. */
function fallbackSettings(userId: string): Settings {
  return {
    user_id: userId,
    timezone: DEFAULT_TIMEZONE,
    morning_time: "09:00:00",
    evening_time: "21:00:00",
    review_dow: 0,
    review_time: "18:00:00",
    display_name: null,
    partner_name: null,
    partner_email: null,
    forgiveness_line: "Lost time is lost. Blaming myself won't get it back; the next 10 minutes might.",
    max_active_tracks: 4,
    ai_notifications: true,
    notification_language: "auto",
    ramp_level: 1,
    ramp_start_date: new Date().toISOString().slice(0, 10),
    updated_at: new Date(0).toISOString(),
  };
}

/** The viewer, or null if not logged in. Use in server actions (which must never redirect mid-form). */
export async function findViewer(): Promise<Viewer | null> {
  const supabase = await createClient();
  const userId = await getUserId(supabase);
  if (!userId) return null;

  // RLS returns only this user's row; maybeSingle() gives null (not an error) if there's none.
  const { data } = await supabase.from("settings").select("*").maybeSingle();
  const settings = data ?? fallbackSettings(userId);
  const now = new Date();
  return { supabase, userId, settings, tz: settings.timezone, now, today: localDate(now, settings.timezone) };
}

/** The viewer, or a redirect to /login. Use in pages. */
export async function getViewer(): Promise<Viewer> {
  const viewer = await findViewer();
  if (!viewer) redirect("/login");
  return viewer;
}
