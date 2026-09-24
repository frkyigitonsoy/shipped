/**
 * Zod schemas shared by forms and server actions.
 *
 * A schema describes what valid input looks like. The server action runs
 * `schema.safeParse(input)` and refuses anything that doesn't fit, with a
 * message a human can act on. Server actions are public endpoints (ADR 0010),
 * so this check happens on the server no matter what the form did.
 *
 * Business rules that need context ("is there already a live item?") are not
 * here; they live in lib/rules.ts. Schemas check shape; rules check meaning.
 */
import { z } from "zod";
import { isLocalDate, isLocalTime, isValidTimeZone } from "./time";
import { TRACKS } from "./rules";

// ---------------------------------------------------------------------------
// Building blocks
// ---------------------------------------------------------------------------

/** Turn "" (an empty form field) into undefined, so "optional" means optional. */
const blankToUndefined = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);

/** Optional free text: trimmed, empty -> undefined, with a length cap. */
export const optionalText = (max = 1000) =>
  z.preprocess(blankToUndefined, z.string().trim().max(max, `Keep it under ${max} characters.`).optional());

/** Required free text with a friendly message. */
export const requiredText = (message: string, max = 1000) =>
  z.string({ error: message }).trim().min(1, message).max(max, `Keep it under ${max} characters.`);

export const localDateField = (message = "Pick a date.") =>
  z.string({ error: message }).refine(isLocalDate, message);

export const localTimeField = (message = "Pick a time.") =>
  z.string({ error: message }).refine(isLocalTime, message);

export const uuidField = z.uuid("That item doesn't exist.");
export const optionalUuid = z.preprocess(blankToUndefined, z.uuid().optional());

export const trackField = z.enum(TRACKS, { error: "Choose a track: cash, build or signal." });

/** FormData -> plain object (each field's last value as a string). */
export function formToObject(form: FormData): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of form.entries()) if (typeof value === "string") out[key] = value;
  return out;
}

/** The first validation message, for showing next to a form. */
export function firstIssue(error: z.ZodError): string {
  return error.issues[0]?.message ?? "Please check the form.";
}

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------

export const emailSchema = z.object({
  email: z.preprocess(
    (v) => (typeof v === "string" ? v.trim().toLowerCase() : v),
    z.email("Enter a valid email address."),
  ),
  next: z.string().optional(),
});

export const otpSchema = z.object({
  email: z.email("Enter a valid email address."),
  // Supabase's email code is 6 digits by default and configurable up to 10.
  token: z.preprocess(
    (v) => (typeof v === "string" ? v.replace(/\s+/g, "") : v),
    z.string().regex(/^\d{6,10}$/, "Enter the code from the email (digits only)."),
  ),
  next: z.string().optional(),
});

// ---------------------------------------------------------------------------
// Items (tracks)
// ---------------------------------------------------------------------------

export const titleField = z
  .string({ error: "Give it a title." })
  .trim()
  .min(3, "A title needs at least 3 characters.")
  .max(120, "Keep the title under 120 characters.");

/** What to do with the item currently live in a track, to make room (the forced dialog). */
// `current_id` is the item the choice was made about (the one shown in the dialog).
const currentIdField = z.uuid("Reload the page and choose again.");
export const resolutionSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("park"), current_id: currentIdField, park_reason: requiredText("Say why you're parking it.", 500), review_on: localDateField("Pick a review date.") }),
  z.object({ kind: z.literal("retire"), current_id: currentIdField, lesson: requiredText("Write the lesson in one sentence.", 500) }),
  z.object({ kind: z.literal("done"), current_id: currentIdField }),
]);
export type Resolution = z.infer<typeof resolutionSchema>;

/**
 * Turns the flat fields of the dialog form (resolution_kind, resolution_park_reason,
 * …) into a Resolution object, or undefined if no resolution was chosen.
 */
export function resolutionFromForm(fields: Record<string, string>) {
  const kind = fields.resolution_kind;
  if (!kind) return undefined;
  return {
    kind,
    current_id: fields.resolution_current_id,
    park_reason: fields.resolution_park_reason,
    review_on: fields.resolution_review_on,
    lesson: fields.resolution_lesson,
  };
}

export const newItemSchema = z.object({
  track: trackField,
  title: titleField,
  why: optionalText(500),
  gates: optionalText(1000),
  // "live" = make it the live item now; "parked" = keep it for later.
  status: z.enum(["live", "parked"], { error: "Choose: live now, or park it." }),
  park_reason: optionalText(500),
  review_on: z.preprocess(blankToUndefined, localDateField().optional()),
  resolution: resolutionSchema.optional(),
});

export const parkSchema = z.object({
  id: uuidField,
  park_reason: requiredText("Say why you're parking it. One line is enough.", 500),
  review_on: localDateField("Pick a date to look at it again."),
});

export const retireSchema = z.object({
  id: uuidField,
  lesson: requiredText("Write the lesson in one sentence before retiring it.", 500),
});

export const itemIdSchema = z.object({ id: uuidField });

export const makeLiveSchema = z.object({
  id: uuidField,
  resolution: resolutionSchema.optional(),
});

// ---------------------------------------------------------------------------
// Shipped log
// ---------------------------------------------------------------------------

export const logEntrySchema = z.object({
  moved_forward: requiredText("What moved forward? One line is enough.", 1000),
  learned: optionalText(1000),
  first_step: optionalText(500),
  item_id: optionalUuid,
});

// ---------------------------------------------------------------------------
// If-then plans
// ---------------------------------------------------------------------------

/** "If <date> <time> <place>, then I <action>." Date and time are local; the action converts them to UTC. */
export const planSchema = z.object({
  item_id: optionalUuid,
  date: localDateField("Pick a day."),
  time: localTimeField("Pick a time."),
  trigger_place: optionalText(120),
  action: requiredText("What will you do? Name the exact first action.", 300),
});

export const planEditSchema = planSchema.extend({ id: uuidField });
export const planIdSchema = z.object({ id: uuidField });

// ---------------------------------------------------------------------------
// Freeze protocol (/stuck)
// ---------------------------------------------------------------------------

export const FEELINGS = ["overwhelm", "fear", "no_conviction", "other"] as const;

export const stuckStartSchema = z.object({
  feeling: z.enum(FEELINGS, { error: "Pick what's going on (any answer is fine)." }),
  tiny_step: requiredText("Write the 10-minute version of the step.", 300),
});
export const stuckIdSchema = z.object({ id: uuidField });

// ---------------------------------------------------------------------------
// Gate review (6-week bets)
// ---------------------------------------------------------------------------

export const gateDecisionSchema = z
  .object({
    id: uuidField,
    decision: z.enum(["continue", "kill"], { error: "Decide: continue or kill." }),
    gate_note: requiredText("Add a note: what did the evidence say?", 1000),
    lesson: optionalText(500),
  })
  .refine((v) => v.decision !== "kill" || (v.lesson ?? "").trim() !== "", {
    error: "Killing the bet retires it, so write the lesson in one sentence.",
    path: ["lesson"],
  });

// ---------------------------------------------------------------------------
// Push subscriptions
// ---------------------------------------------------------------------------

/**
 * The same allowlist as the database CHECK on push_subscriptions.endpoint:
 * only real push services (Apple, Google, Mozilla, Microsoft). ADR 0005.
 */
export const PUSH_ENDPOINT_RE =
  /^https:\/\/(web\.push\.apple\.com|fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9-]+\.notify\.windows\.com)\//;

export const pushSubscriptionSchema = z.object({
  endpoint: z.string().regex(PUSH_ENDPOINT_RE, "This browser's push service isn't supported."),
  keys: z.object({ p256dh: z.string().min(20).max(200), auth: z.string().min(8).max(100) }),
});

// ---------------------------------------------------------------------------
// Settings (also used by later milestones)
// ---------------------------------------------------------------------------

export const settingsSchema = z.object({
  timezone: z.string().refine(isValidTimeZone, "That time zone isn't recognised (example: Europe/Istanbul)."),
  morning_time: localTimeField("Pick a morning time."),
  evening_time: localTimeField("Pick an evening time."),
  review_dow: z.coerce.number().int().min(0).max(6),
  review_time: localTimeField("Pick a review time."),
  display_name: optionalText(60),
  partner_name: optionalText(80),
  partner_email: z.preprocess(blankToUndefined, z.email("Enter a valid email for your partner.").optional()),
  forgiveness_line: requiredText("Write a forgiveness line. It's what you'll read when you're stuck.", 300),
});
