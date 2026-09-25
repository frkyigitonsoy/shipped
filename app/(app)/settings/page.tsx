/**
 * /settings (spec §9.7): your times and people, notifications on this device,
 * and a window into what the scheduler has been doing (spec §12).
 */
import type { Metadata } from "next";
import { publicEnv } from "@/lib/env";
import { PARTNER_EMAIL_TIME } from "@/lib/partner-email";
import { formatInstant, formatLocalDate } from "@/lib/time";
import { getViewer } from "@/lib/viewer";
import { PageHeader, Section } from "@/components/ui";
import { Notifications } from "./Notifications";
import { PartnerEmailTests } from "./PartnerEmail";
import { SettingsForm } from "./SettingsForm";
import { SignOutButton } from "./SignOutButton";

export const metadata: Metadata = { title: "Settings" };

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export default async function SettingsPage() {
  const { supabase, settings, tz, now } = await getViewer();

  const [{ data: claims }, { data: recent }, { data: upcoming }, { data: lastEmail }] = await Promise.all([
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
    supabase.from("partner_emails").select("week_start, sent_at, error").order("week_start", { ascending: false }).limit(1).maybeSingle(),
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

      <Section title="Weekly partner email">
        <p className="mb-3 text-[15px] leading-relaxed text-ink-2">
          {settings.partner_email ? (
            <>
              Every {DAY_NAMES[settings.review_dow]} from {PARTNER_EMAIL_TIME}, {settings.partner_name || "your partner"} (
              {settings.partner_email}) gets your week, whether or not you did the review.
            </>
          ) : (
            <>Add a partner and their email above, and they&apos;ll get a short summary of your week, every week.</>
          )}
        </p>
        {lastEmail ? (
          <p className={lastEmail.error ? "mb-3 text-sm text-accent" : "mb-3 text-sm text-ink-3"}>
            {lastEmail.error
              ? `The email for the week of ${formatLocalDate(lastEmail.week_start, "d MMM")} couldn't be sent: ${lastEmail.error}`
              : `Last sent: the week of ${formatLocalDate(lastEmail.week_start, "d MMM")}, on ${formatInstant(lastEmail.sent_at, tz, "EEE d MMM, HH:mm")}.`}
          </p>
        ) : null}
        <PartnerEmailTests partnerEmail={settings.partner_email} />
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
        <div className="mt-3">
          <SignOutButton />
        </div>
      </Section>
    </>
  );
}
