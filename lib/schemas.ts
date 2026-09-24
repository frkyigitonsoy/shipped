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
