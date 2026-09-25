/**
 * The weekly partner email (spec §9.6): what it says, and how it's sent.
 *
 * `buildPartnerEmail` is pure: data in, subject and text out. That makes it
 * testable and lets the settings screen send the exact same email as a test.
 * `sendEmail` is the only function here that talks to the outside world (Resend).
 *
 * Tone rules from the spec: plain and short. No commentary, no scores, no
 * comparison with other weeks. The partner gets facts; they can bring the warmth.
 */
import "server-only";
import { Resend } from "resend";
import { requireEnv } from "./env";
import { TRACK_LABELS, TRACKS, type Track } from "./rules";
import { addDays, formatInstant, formatLocalDate, type LocalDate } from "./time";
import { planSentence } from "./schedule";

export type PartnerEmailInput = {
  ownerName: string | null;
  weekStart: LocalDate; // Monday of the week being summarised
  timeZone: string;
  reviewCompleted: boolean;
  entries: { entry_date: LocalDate; moved_forward: string }[];
  liveItems: { track: Track; title: string; cycle_ends_on: LocalDate | null }[];
  nextWeekPlans: { trigger_at: string; trigger_place: string | null; action: string }[];
  gateDecisions: { title: string; gate_decision: "continue" | "kill"; gate_note: string | null }[];
};

/** "21–27 Sep 2026", or "28 Sep – 4 Oct 2026" when the week spans two months. */
export function weekRange(weekStart: LocalDate): string {
  const weekEnd = addDays(weekStart, 6);
  const sameMonth = weekStart.slice(0, 7) === weekEnd.slice(0, 7);
  return sameMonth
    ? `${formatLocalDate(weekStart, "d")}–${formatLocalDate(weekEnd, "d MMM yyyy")}`
    : `${formatLocalDate(weekStart, "d MMM")} – ${formatLocalDate(weekEnd, "d MMM yyyy")}`;
}

export function buildPartnerEmail(input: PartnerEmailInput): { subject: string; text: string } {
  const range = weekRange(input.weekStart);
  const who = input.ownerName?.trim();
  const subject = who ? `${who}'s week — ${range}` : `Weekly update — ${range}`;

  const lines: string[] = [];
  lines.push(input.reviewCompleted ? "Weekly review: done." : "Weekly review: not done this week.");
  lines.push("");

  lines.push(`Shipped this week: ${input.entries.length}`);
  for (const e of [...input.entries].sort((a, b) => a.entry_date.localeCompare(b.entry_date))) {
    lines.push(`- ${formatLocalDate(e.entry_date, "EEE")}: ${e.moved_forward.trim()}`);
  }
  lines.push("");

  lines.push("Live now:");
  for (const track of TRACKS) {
    const item = input.liveItems.find((i) => i.track === track);
    const gate = item?.cycle_ends_on ? ` (gate ${formatLocalDate(item.cycle_ends_on, "d MMM")})` : "";
    lines.push(`- ${TRACK_LABELS[track]}: ${item ? item.title + gate : "nothing live"}`);
  }
  lines.push("");

  lines.push("Next week's plans:");
  if (input.nextWeekPlans.length === 0) lines.push("- none yet");
  for (const p of [...input.nextWeekPlans].sort((a, b) => a.trigger_at.localeCompare(b.trigger_at))) {
    lines.push(`- ${formatInstant(p.trigger_at, input.timeZone, "EEE")}: ${planSentence(p, input.timeZone)}`);
  }

  if (input.gateDecisions.length > 0) {
    lines.push("");
    lines.push("Gate decisions:");
    for (const g of input.gateDecisions) {
      const note = g.gate_note?.trim() ? ` ${g.gate_note.trim()}` : "";
      lines.push(`- ${g.title}: ${g.gate_decision}.${note}`);
    }
  }

  lines.push("");
  lines.push("Sent automatically by Shipped at the end of each week.");
  return { subject, text: lines.join("\n") };
}

export type SendResult =
  | { ok: true; id: string }
  /** retryable: a temporary problem (network, rate limit, Resend down); false = it will fail again as is. */
  | { ok: false; message: string; retryable: boolean };

/** Resend's test sender only delivers to your own address; say so plainly. */
function explain(message: string): string {
  return /testing emails|own email address|verify a domain/i.test(message)
    ? "Resend's test sender (onboarding@resend.dev) only delivers to your own Resend address. To email your partner, verify a domain in Resend (docs/SETUP.md, step 3)."
    : message;
}

/**
 * Send one plain-text email through Resend. Never throws: failures come back as a message.
 *
 * `idempotencyKey`: if the same key is sent twice within 24 hours, Resend sends
 * the email only once. The weekly email uses "partner-email/<user>/<week>", a
 * second guard next to the partner_emails table (ADR 0008).
 */
export async function sendEmail(to: string, subject: string, text: string, idempotencyKey?: string): Promise<SendResult> {
  let env;
  try {
    env = requireEnv(["RESEND_API_KEY", "EMAIL_FROM"], "Email");
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err), retryable: false };
  }
  try {
    // Created per call, not at module load: the constructor throws without a key,
    // and this module is loaded during `next build` when no key may exist.
    const resend = new Resend(env.RESEND_API_KEY);
    const { data, error } = await resend.emails.send(
      { from: env.EMAIL_FROM, to: [to], subject, text },
      idempotencyKey ? { idempotencyKey } : undefined,
    );
    if (error || !data) {
      const status = error?.statusCode ?? null;
      // 4xx (except 429 "slow down") = the request itself is wrong; retrying won't help.
      const retryable = status === null || status === 429 || status >= 500;
      return { ok: false, message: explain(error?.message ?? "Resend returned no id."), retryable };
    }
    return { ok: true, id: data.id };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err), retryable: true };
  }
}
