/**
 * Layout for every logged-in screen. The "(app)" folder is a *route group*:
 * the parentheses keep it out of the URL (app/(app)/log/page.tsx is /log), and
 * let all these pages share this layout.
 *
 * proxy.ts already redirects logged-out visitors, but we check again here.
 * Defense in depth: if the proxy matcher is ever misconfigured, the pages
 * still refuse to render without a user (and the database would refuse the
 * query anyway: a logged-out request runs as `anon`, which has no table grants).
 */
import { redirect } from "next/navigation";
import { Nav } from "@/components/Nav";
import { ServiceWorker } from "@/components/ServiceWorker";
import { createClient, getUserId } from "@/lib/supabase/server";

export default async function AppLayout({ children }: LayoutProps<"/">) {
  const supabase = await createClient();
  if (!(await getUserId(supabase))) redirect("/login");

  return (
    <>
      <main className="mx-auto min-h-dvh max-w-xl px-5 pb-[calc(6rem+env(safe-area-inset-bottom))] pt-[max(1.25rem,env(safe-area-inset-top))]">
        {children}
      </main>
      <Nav />
      <ServiceWorker />
    </>
  );
}
