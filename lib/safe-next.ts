/**
 * Only allow redirects to our own pages ("/log", not "https://evil.example").
 *
 * After login we send you back where you were going (?next=/log). Without this
 * check, a crafted link could pass ?next=https://evil.example and bounce you to
 * another site right after a real login. That's called an "open redirect".
 */
export function safeNext(next: string | null | undefined): string {
  if (!next || !next.startsWith("/")) return "/";
  // "//evil.example" and "/\evil.example" are read by browsers as other sites.
  if (next.startsWith("//") || next.startsWith("/\\")) return "/";
  return next;
}
