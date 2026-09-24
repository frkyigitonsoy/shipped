/**
 * The web app manifest, served at /manifest.webmanifest (Next.js adds the
 * <link rel="manifest"> tag automatically). It tells the phone the app's name,
 * icons, and to open full-screen ("standalone") from the Home Screen, which
 * iOS requires before it allows push notifications (ADR 0001, 0011).
 *
 * proxy.ts lets this URL through without login: phones fetch it without cookies.
 */
import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "Shipped",
    short_name: "Shipped",
    description: "Evidence over eureka.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#f6f3ec",
    theme_color: "#f6f3ec",
    icons: [
      // One purpose per entry: Next 16's types reject the old "any maskable" string.
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
