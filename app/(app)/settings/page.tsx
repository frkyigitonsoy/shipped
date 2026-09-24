/**
 * /settings (spec §9.7): your times and people, notifications on this device,
 * and a window into what the scheduler has been doing (spec §12).
 */
import type { Metadata } from "next";
import { signOut } from "@/lib/actions/auth";
import { publicEnv } from "@/lib/env";
import { formatInstant } from "@/lib/time";
import { getViewer } from "@/lib/viewer";
import { PageHeader, Section } from "@/components/ui";
import { Notifications } from "./Notifications";
import { SettingsForm } from "./SettingsForm";

export const metadata: Metadata = { title: "Settings" };

export default async function SettingsPage() {
  const { supabase, settings, tz, now } = await getViewer();

  const [{ data: claims }, { data: recent }, { data: upcoming }] = await Promise.all([
    supabase.auth.getClaims(),
    supabase
      .from("notifications")
      .select("id, kind, title, body, fire_at, sent_at, error")
      .lte("fire_at", now.toISOString())
      .order("fire_at", { ascending: false })
      .limit(10),
    supabase
      .from("notifications")
      .select("id, kind, title, body, fire_at")
      .is("sent_at", null)
      .gt("fire_at", now.toISOString())
      .order("fire_at")
      .limit(3),
  ]);
  const email = claims?.claims.email;
  const timeZones = Intl.supportedValuesOf("timeZone");
  if (!timeZones.includes(settings.timezone)) timeZones.unshift(settings.timezone);

  return (
    <>
      <PageHeader title="Settings" />

      <Section title="Your rhythm">
        <SettingsForm settings={settings} timeZones={timeZones} />
      </Section>

      <Section title="Notifications on this device">
        <Notifications vapidPublicKey={publicEnv.vapidPublicKey} />
      </Section>

      <Section title="What the scheduler is doing">
        {upcoming && upcoming.length > 0 ? (
          <>
            <h3 className="mb-2 text-sm font-medium text-ink-2">Coming up</h3>
            <ul className="mb-5 flex flex-col gap-2">
              {upcoming.map((n) => (
                <li key={n.id} className="grid grid-cols-[6.5rem_1fr] gap-3 text-sm">
                  <span className="tabular text-ink-3">{formatInstant(n.fire_at, tz, "EEE HH:mm")}</span>
                  <span className="text-ink-2">{n.body}</span>
                </li>
              ))}
            </ul>
          </>
        ) : null}
        <h3 className="mb-2 text-sm font-medium text-ink-2">Last 10</h3>
        {recent && recent.length > 0 ? (
          <ul className="flex flex-col divide-y divide-rule border-y border-rule">
            {recent.map((n) => (
              <li key={n.id} className="grid grid-cols-[6.5rem_1fr] gap-3 py-2.5 text-sm">
                <span className="tabular text-ink-3">{formatInstant(n.fire_at, tz, "EEE HH:mm")}</span>
                <span className="flex flex-col gap-0.5">
                  <span>{n.title}: <span className="text-ink-2">{n.body}</span></span>
                  <span className={n.error ? "text-accent" : "text-ink-3"}>
                    {n.error
                      ? n.error
                      : n.sent_at
                        ? `sent ${formatInstant(n.sent_at, tz, "HH:mm:ss")}`
                        : "waiting for the next tick"}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-ink-3">Nothing yet. Once the scheduler runs (docs/SETUP.md, step 7), each reminder appears here.</p>
        )}
      </Section>

      <Section title="Account">
        <p className="text-ink-2">
          Logged in as <span className="text-ink">{email ?? "you"}</span>.
        </p>
        <form action={signOut} className="mt-3">
          <button type="submit" className="min-h-12 text-[15px] text-ink-2 underline underline-offset-4">
            Sign out on this device
          </button>
        </form>
      </Section>
    </>
  );
}
