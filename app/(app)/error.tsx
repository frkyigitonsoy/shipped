"use client";
/**
 * The last line of defence (spec §12: nothing crashes to a blank screen).
 * If a logged-in page throws while rendering, Next.js shows this instead of the
 * page, inside the normal layout, with a way to try again.
 */
export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="flex flex-col gap-4 pt-10">
      <h1 className="font-serif text-3xl">Something went wrong here.</h1>
      <p className="text-ink-2">
        Nothing you saved is lost. Try again; if it keeps happening, the details are in the server logs
        {error.digest ? ` (reference ${error.digest})` : ""}.
      </p>
      <button type="button" onClick={reset} className="min-h-12 self-start rounded-lg bg-accent px-5 font-medium text-accent-ink">
        Try again
      </button>
    </div>
  );
}
