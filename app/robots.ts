// A private tool: ask every search engine to stay out (spec §8).
// This is a polite request, not security; the login is the security.
import type { MetadataRoute } from "next";

export default function robots(): MetadataRoute.Robots {
  return { rules: { userAgent: "*", disallow: "/" } };
}
