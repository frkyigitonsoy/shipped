/**
 * proxy.ts runs before every matching request (Next.js 16's new name for
 * middleware.ts; it must live at the project root and export `proxy`).
 *
 * It does two jobs:
 *   1. Keeps the Supabase login fresh. Session tokens expire after about an
 *      hour; the refresh happens here, and the new cookie is sent back with the response.
 *   2. Guards the app: no valid session -> redirect to /login.
 *      Public paths (login, the auth callback, the scheduler endpoint, the PWA
 *      files) are let through.
 *
 * Why the redirect lives here and not in each page: one place to get right.
 * Pages still check the user themselves (defense in depth), and the database is
 * the final guard: a request without a session runs as `anon`, which has no
 * table grants, so it's refused with "permission denied" (ADR 0005).
 */
import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

/** Paths anyone may open without logging in. */
const PUBLIC_PATHS = ["/login", "/auth/callback", "/api/tick", "/manifest.webmanifest", "/sw.js", "/robots.txt"];

function isPublic(pathname: string): boolean {
  return PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`)) || pathname.startsWith("/icons/");
}

export async function proxy(request: NextRequest) {
  // The scheduler authenticates with its own secret, not a cookie: skip Supabase entirely.
  if (request.nextUrl.pathname.startsWith("/api/tick")) return NextResponse.next();

  // Supabase may need to write refreshed cookies (possibly in several calls).
  // Collect them all, then attach them to whichever response we return.
  const pendingCookies: { name: string; value: string; options: CookieOptions }[] = [];
  const pendingHeaders: Record<string, string> = {};

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet, headers) {
          // Also update the incoming request, so pages rendered for *this*
          // request already see the refreshed session.
          for (const { name, value } of cookiesToSet) request.cookies.set(name, value);
          pendingCookies.push(...cookiesToSet);
          // Supabase asks for "don't cache this" headers whenever it sets auth
          // cookies, so a CDN never serves one user's cookie to another.
          Object.assign(pendingHeaders, headers);
        },
      },
    },
  );

  // Verify the session (and refresh it if it's about to expire).
  // Nothing may run between createServerClient and this call (Supabase's rule),
  // otherwise a refresh can be lost and the user randomly logged out.
  const { data } = await supabase.auth.getClaims();
  const loggedIn = Boolean(data?.claims.sub);

  const { pathname, search } = request.nextUrl;
  let response: NextResponse;
  if (!loggedIn && !isPublic(pathname)) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    // Remember where they were going, so login can return them there.
    if (pathname !== "/") url.searchParams.set("next", pathname + search);
    response = NextResponse.redirect(url);
  } else if (loggedIn && pathname === "/login") {
    response = NextResponse.redirect(new URL("/", request.url));
  } else {
    response = NextResponse.next({ request });
  }

  for (const { name, value, options } of pendingCookies) response.cookies.set(name, value, options);
  for (const [key, value] of Object.entries(pendingHeaders)) response.headers.set(key, value);
  return response;
}

export const config = {
  // Run on everything except Next.js build assets and image files. Those never
  // need a login check, and skipping them keeps every page load fast.
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.png|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)"],
};
