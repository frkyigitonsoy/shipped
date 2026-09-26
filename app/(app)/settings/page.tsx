/**
 * /settings (spec §9.7): your times and people, notifications on this device,
 * and a window into what the scheduler has been doing (spec §12).
 */
import type { Metadata } from "next";
import { publicEnv } from "@/lib/env";
import { PARTNER_EMAIL_TIME } from "@/lib/partner-email";
import { maxUsdPerDay } from "@/lib/ai/client";
import { dayBounds, formatInstant, formatLocalDate, zonedToUtc } from "@/lib/time";
import { getViewer } from "@/lib/viewer";
import { PageHeader, Section } from "@/components/ui";
import { AiNotifications } from "./AiNotifications";
import { Notifications } from "./Notifications";
import { PartnerEmailTests } from "./PartnerEmail";
import { SettingsForm } from "./SettingsForm";
import { SignOutButton } from "./SignOutButton";

export const metadata: Metadata = { title: "Settings" };

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export default async function SettingsPage() {
  const { supabase, settings, tz, now, today } = await getViewer();
  const monthStart = zonedToUtc(`${today.slice(0, 8)}01`, "00:00", tz).toISOString();

  const [{ data: claims }, { data: recent }, { data: upcoming }, { data: lastEmail }, { data: aiMonth }, { data: aiRecent }] = await Promise.all([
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
    supabase.from("ai_calls").select("usd, created_at").gte("created_at", monthStart),
    supabase.from("ai_calls").select("id, feature, model, usd, ok, error, created_at").order("created_at", { ascending: false }).limit(10),
  ]);
  const todayStart = dayBounds(today, tz).start;
  const spentMonth = (aiMonth ?? []).reduce((sum, r) => sum + Number(r.usd), 0);
  const spentToday = (aiMonth ?? []).filter((r) => r.created_at >= todayStart).reduce((sum, r) => sum + Number(r.usd), 0);
  const aiOn = Boolean(process.env.ANTHROPIC_API_KEY?.trim());
  const sttOn = Boolean(process.env.OPENAI_API_KEY?.trim());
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

      <Section title="AI-written notifications">
        <AiNotifications enabled={settings.ai_notifications} language={settings.notification_language} />
      </Section>

      <Section title="AI">
        {!aiOn ? <p className="mb-3 text-[15px] text-ink-2">AI is off (no key). Everything works the manual way.</p> : null}
        {aiOn && !sttOn ? <p className="mb-3 text-[15px] text-ink-2">Speech-to-text is off (no OpenAI key): capture works by typing.</p> : null}
        <dl className="mb-4 grid grid-cols-2 gap-3">
          <div className="rounded-lg border border-rule px-4 py-3">
            <dt className="text-sm text-ink-3">Today</dt>
            <dd className="tabular text-lg">
              ${spentToday.toFixed(3)} <span className="text-sm text-ink-3">of ${maxUsdPerDay().toFixed(2)}</span>
            </dd>
          </div>
          <div className="rounded-lg border border-rule px-4 py-3">
            <dt className="text-sm text-ink-3">This month</dt>
            <dd className="tabular text-lg">${spentMonth.toFixed(3)}</dd>
          </div>
        </dl>
        <h3 className="mb-2 text-sm font-medium text-ink-2">Last 10 AI calls</h3>
        {aiRecent && aiRecent.length > 0 ? (
          <ul className="flex flex-col divide-y divide-rule border-y border-rule">
            {aiRecent.map((c) => (
              <li key={c.id} className="grid grid-cols-[6.5rem_1fr_auto] gap-3 py-2.5 text-sm">
                <span className="tabular text-ink-3">{formatInstant(c.created_at, tz, "EEE HH:mm")}</span>
                <span className="flex flex-col">
                  <span>{c.feature.replace("_", " ")}</span>
                  <span className={c.ok ? "text-ink-3" : "text-accent"}>{c.ok ? "ok" : (c.error ?? "failed")}</span>
                </span>
                <span className="tabular text-ink-2">${Number(c.usd).toFixed(4)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-ink-3">No AI calls yet.</p>
        )}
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

      <Section title="Your data">
        <p className="mb-3 text-[15px] leading-relaxed text-ink-2">
          Everything lives in your Supabase database, and nothing is ever deleted. Download a copy you keep yourself: tracks, items, steps,
          plans, log, reviews, stuck moments, blocks and captures, as one JSON file.
        </p>
        <a href="/api/export" download className="inline-flex min-h-12 items-center justify-center rounded-lg border border-rule px-5 text-[15px] font-medium">
          Download my data
        </a>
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
