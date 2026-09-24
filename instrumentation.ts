/**
 * Next.js calls register() once when a server instance starts, before it
 * handles any request. We use it to check environment variables at boot
 * (spec §5): a missing Supabase URL fails loudly here, with the variable's
 * name and where to find it, instead of as a confusing error on first page load.
 * It doesn't run during `next build`.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { checkEnvAtBoot } = await import("./lib/env");
    checkEnvAtBoot();
  }
}
