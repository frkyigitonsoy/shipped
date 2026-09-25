/**
 * Only allow redirects to our own pages ("/log", not "https://evil.example").
 *
 * After login we send you back where you were going (?next=/log). Without this
 * check, a crafted link could pass ?next=https://evil.example and bounce you to
 * another site right after a real login. That's called an "open redirect".
 *
 * Checking the first characters isn't enough: browsers quietly drop tabs and
 * newlines from URLs, so "/\t/evil.example" becomes "//evil.example", which is
 * another site. So we let the URL parser decide: resolve the value against a
 * dummy origin, and accept it only if it stays on that origin.
 */
export function safeNext(next: string | null | undefined): string {
  if (!next || !next.startsWith("/")) return "/";
  // Control characters (tab, newline…) and backslashes have no business in our paths.
  if (/[\u0000-\u001f\u007f\\]/.test(next)) return "/";
  try {
    const base = "http://same.origin.invalid";
    const url = new URL(next, base);
    if (url.origin !== base) return "/";
    return url.pathname + url.search + url.hash;
  } catch {
    return "/";
  }
}
