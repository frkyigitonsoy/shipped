/**
 * /login: the only page reachable without an account (with the auth callback).
 * The form itself is a Client Component (it has two steps and remembers the
 * email between them); this page just reads the URL and frames it.
 */
import type { Metadata } from "next";
import { LoginForm } from "./LoginForm";

export const metadata: Metadata = { title: "Log in" };

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  // Next 16: searchParams is a Promise. Reading it also makes this page render
  // per request (not prebuilt), which is what a login page with ?next= needs.
  const params = await searchParams;
  const next = typeof params.next === "string" ? params.next : undefined;
  const linkFailed = params.error === "link";

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center px-6 pb-[max(2rem,env(safe-area-inset-bottom))] pt-[max(2rem,env(safe-area-inset-top))]">
      <div className="mb-10">
        <h1 className="font-serif text-5xl tracking-[-0.02em]">Shipped</h1>
        <p className="mt-2 text-ink-2">Evidence over eureka.</p>
      </div>
      <LoginForm next={next} linkFailed={linkFailed} />
    </main>
  );
}
