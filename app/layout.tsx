/**
 * The root layout wraps every page: <html>, <body>, fonts, and the tags that
 * make the site installable as a Home Screen app (ADR 0001).
 */
import type { Metadata, Viewport } from "next";
import { Fraunces, IBM_Plex_Sans } from "next/font/google";
import "./globals.css";

// next/font downloads these at build time and serves them from our own domain:
// no request to Google from the phone, and no layout jump while fonts load.
// Fraunces: a soft, characterful serif for the few big moments (the shipped count).
const display = Fraunces({
  subsets: ["latin", "latin-ext"],
  variable: "--font-display",
  axes: ["opsz"],
  display: "swap",
});
// IBM Plex Sans: plain, sturdy, a little mechanical. It reads like a tool, not a pep talk.
const text = IBM_Plex_Sans({
  subsets: ["latin", "latin-ext"],
  weight: ["400", "500", "600"],
  variable: "--font-text",
  display: "swap",
});

export const metadata: Metadata = {
  title: { default: "Shipped", template: "%s · Shipped" },
  description: "Evidence over eureka.",
  applicationName: "Shipped",
  // iOS Home Screen: app title and status bar. (Standalone mode itself comes from the manifest.)
  appleWebApp: { capable: true, title: "Shipped", statusBarStyle: "default" },
  icons: {
    // iOS uses this for the Home Screen icon, not the manifest icons.
    apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
  formatDetection: { telephone: false },
  robots: { index: false, follow: false },
  // Next 16 emits the newer "mobile-web-app-capable"; older iOS versions read this name.
  other: { "apple-mobile-web-app-capable": "yes" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // Draw edge to edge on notched iPhones; globals.css pads with env(safe-area-inset-*).
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f6f3ec" },
    { media: "(prefers-color-scheme: dark)", color: "#141311" },
  ],
  colorScheme: "light dark",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${display.variable} ${text.variable}`}>
      <body className="bg-paper text-ink antialiased">{children}</body>
    </html>
  );
}
