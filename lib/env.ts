/**
 * Environment variables, checked once, explained in plain language (spec §5).
 *
 * An environment variable is a setting handed to the app from outside the code,
 * so secrets never live in the repository. Locally they come from .env.local;
 * on Vercel from the project's Environment Variables page.
 *
 * Two tiers:
 *   - core:    the app can't start without them (Supabase URL + key, app URL).
 *              Missing -> the server refuses to boot, with a message naming them.
 *   - feature: one feature needs them (the scheduler, push, email).
 *              Missing -> a warning at boot, and that feature explains itself
 *              when used, so `npm run dev` keeps working while you set things up.
 *
 * instrumentation.ts calls checkEnvAtBoot() when the server starts.
 *
 * This file is server-only. Browser code reads the three NEXT_PUBLIC_ values
 * directly from process.env (see lib/supabase/client.ts for why).
 */
import "server-only";
import { z } from "zod";

type VarInfo = { tier: "core" | "feature"; what: string; where: string };

/** What each variable is and where to get it. Used in every error message. */
export const ENV_VARS = {
  NEXT_PUBLIC_SUPABASE_URL: {
    tier: "core",
    what: "your Supabase project's URL",
    where: "Supabase dashboard -> Project Settings -> Data API (https://<ref>.supabase.co)",
  },
  NEXT_PUBLIC_SUPABASE_ANON_KEY: {
    tier: "core",
    what: "the Supabase publishable (public) key",
    where: "Supabase dashboard -> Project Settings -> API Keys -> Publishable key (sb_publishable_...)",
  },
  NEXT_PUBLIC_APP_URL: {
    tier: "core",
    what: "where the app lives",
    where: "http://localhost:3000 locally; your https://...vercel.app URL on Vercel",
  },
  SUPABASE_SERVICE_ROLE_KEY: {
    tier: "feature",
    what: "the Supabase secret key, used only by the scheduler",
    where: "Supabase dashboard -> Project Settings -> API Keys -> Secret keys (sb_secret_...)",
  },
  TICK_SECRET: {
    tier: "feature",
    what: "the shared secret between pg_cron and /api/tick",
    where: "generate with: openssl rand -hex 32 (the same value goes into Supabase Vault)",
  },
  NEXT_PUBLIC_VAPID_PUBLIC_KEY: {
    tier: "feature",
    what: "the Web Push public key",
    where: "generate with: npx web-push generate-vapid-keys",
  },
  VAPID_PRIVATE_KEY: {
    tier: "feature",
    what: "the Web Push private key",
    where: "generate with: npx web-push generate-vapid-keys (the pair of the public key)",
  },
  VAPID_SUBJECT: {
    tier: "feature",
    what: "a contact address for push services",
    where: "mailto:you@example.com",
  },
  RESEND_API_KEY: {
    tier: "feature",
    what: "the Resend API key for the weekly partner email",
    where: "resend.com -> API Keys -> Create API key (re_...)",
  },
  EMAIL_FROM: {
    tier: "feature",
    what: "the sender of the partner email",
    where: "'Shipped <onboarding@resend.dev>' for testing, or an address on a domain verified in Resend",
  },
  ANTHROPIC_API_KEY: {
    tier: "feature",
    what: "the Anthropic key for every AI feature (capture parsing, coaching, the review copilot, notification wording)",
    where: "console.anthropic.com -> API Keys (a personal key in a single workspace; no workspace header needed)",
  },
  OPENAI_API_KEY: {
    tier: "feature",
    what: "the OpenAI key, used only for speech-to-text",
    where: "platform.openai.com -> API keys",
  },
  MAX_AI_USD_PER_DAY: {
    tier: "feature",
    what: "the daily ceiling for all AI and speech-to-text spend, in US dollars",
    where: "a number, e.g. 1.00 (the default when unset)",
  },
} satisfies Record<string, VarInfo>;

export type EnvName = keyof typeof ENV_VARS;

// An empty value in .env.local ("KEY=") means "not set", not "set to nothing".
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? undefined : v), schema.optional());

const schema = z.object({
  NEXT_PUBLIC_SUPABASE_URL: z.url({ protocol: /^https?$/ }),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: z.string().min(20),
  NEXT_PUBLIC_APP_URL: z.url({ protocol: /^https?$/ }),
  SUPABASE_SERVICE_ROLE_KEY: optional(z.string().min(20)),
  TICK_SECRET: optional(z.string().min(32, "must be at least 32 characters (use openssl rand -hex 32)")),
  NEXT_PUBLIC_VAPID_PUBLIC_KEY: optional(z.string().min(40)),
  VAPID_PRIVATE_KEY: optional(z.string().min(20)),
  VAPID_SUBJECT: optional(z.string().regex(/^(mailto:|https:\/\/)/, "must start with mailto: or https://")),
  RESEND_API_KEY: optional(z.string().min(10)),
  EMAIL_FROM: optional(z.string().min(3)),
  ANTHROPIC_API_KEY: optional(z.string().min(20)),
  OPENAI_API_KEY: optional(z.string().min(20)),
  MAX_AI_USD_PER_DAY: optional(z.coerce.number().nonnegative("must be 0 or more")),
});

export type Env = z.infer<typeof schema>;

export class EnvError extends Error {
  override name = "EnvError";
}

function describe(name: EnvName): string {
  const info = ENV_VARS[name];
  return `  - ${name}: ${info.what}.\n      Get it from: ${info.where}`;
}

let cached: Env | undefined;

/**
 * All environment variables, validated. Throws an EnvError naming every missing
 * or malformed *core* variable. Feature variables may be undefined.
 */
export function serverEnv(): Env {
  if (cached) return cached;
  const raw = Object.fromEntries(Object.keys(ENV_VARS).map((k) => [k, process.env[k]]));
  const result = schema.safeParse(raw);
  if (!result.success) {
    const problems = result.error.issues.map((issue) => {
      const name = String(issue.path[0]) as EnvName;
      const missing = raw[name] == null || String(raw[name]).trim() === "";
      return missing ? describe(name) : `  - ${name} is set but looks wrong: ${issue.message}`;
    });
    throw new EnvError(
      `Shipped can't start: some settings are missing or invalid.\n${problems.join("\n")}\n` +
        `Put them in .env.local (local) or Vercel -> Project -> Settings -> Environment Variables, then restart.`,
    );
  }
  cached = result.data;
  return cached;
}

/** Feature variables that are not set, for the boot-time warning. */
export function missingFeatureVars(env: Env = serverEnv()): EnvName[] {
  return (Object.keys(ENV_VARS) as EnvName[]).filter((k) => ENV_VARS[k].tier === "feature" && !env[k]);
}

type WithRequired<K extends EnvName> = Env & { [P in K]-?: NonNullable<Env[P]> };

/**
 * Use at the start of a feature that needs some feature variables:
 *   const env = requireEnv(["RESEND_API_KEY"], "The partner email");
 * Throws an EnvError that says, in plain words, what's missing and where to get it.
 */
export function requireEnv<K extends EnvName>(names: K[], feature: string): WithRequired<K> {
  const env = serverEnv();
  const missing = names.filter((n) => !env[n]);
  if (missing.length > 0) {
    throw new EnvError(`${feature} isn't set up yet. Missing:\n${missing.map(describe).join("\n")}`);
  }
  return env as WithRequired<K>;
}

/** Public values, safe for the browser, validated on the server. */
export const publicEnv = {
  get supabaseUrl() {
    return serverEnv().NEXT_PUBLIC_SUPABASE_URL;
  },
  get supabaseKey() {
    return serverEnv().NEXT_PUBLIC_SUPABASE_ANON_KEY;
  },
  get appUrl() {
    return serverEnv().NEXT_PUBLIC_APP_URL.replace(/\/+$/, "");
  },
  get vapidPublicKey() {
    return serverEnv().NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? null;
  },
};

/** Called once when the server boots (instrumentation.ts). */
export function checkEnvAtBoot(): void {
  const env = serverEnv(); // throws, with names, if a core variable is missing
  const missing = missingFeatureVars(env);
  if (missing.length > 0) {
    console.warn(
      `[shipped] Running with some features switched off until these are set:\n${missing.map(describe).join("\n")}`,
    );
  }
}
