"use client";
/**
 * The bottom tab bar, with the capture mic in the middle (v2 §4.3: "fixed at
 * the bottom centre of every app page, thumb-sized"). It's a Client Component
 * only because it highlights the current tab, which needs the URL (usePathname).
 *
 * Review isn't a tab any more: Today shows it on review day, and links to it.
 * It sits above the iPhone's home indicator thanks to env(safe-area-inset-bottom).
 */
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cx } from "./ui";

const LEFT = [
  { href: "/", label: "Today" },
  { href: "/tracks", label: "Tracks" },
] as const;
const RIGHT = [
  { href: "/log", label: "Log" },
  { href: "/settings", label: "Settings" },
] as const;

export function Nav() {
  const pathname = usePathname();
  const isActive = (href: string) => (href === "/" ? pathname === "/" : pathname.startsWith(href));
  const tab = (t: { href: string; label: string }) => (
    <li key={t.href} className="flex-1">
      <Link
        href={t.href}
        aria-current={isActive(t.href) ? "page" : undefined}
        className={cx("flex min-h-14 items-center justify-center text-[13px] font-medium tracking-wide", isActive(t.href) ? "text-ink" : "text-ink-3")}
      >
        {t.label}
      </Link>
    </li>
  );

  return (
    <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-20 border-t border-rule bg-paper/95 backdrop-blur pb-[env(safe-area-inset-bottom)]">
      <ul className="mx-auto flex max-w-xl items-center">
        {LEFT.map(tab)}
        <li className="flex flex-1 justify-center">
          <Link
            href="/capture"
            aria-label="Capture: say what's on your mind"
            aria-current={pathname.startsWith("/capture") ? "page" : undefined}
            className="flex size-14 items-center justify-center rounded-full bg-accent text-accent-ink shadow-[0_6px_18px_-8px_rgb(0_0_0/0.45)] active:brightness-95"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className="size-7" aria-hidden>
              <rect x="9" y="3" width="6" height="11" rx="3" />
              <path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7" />
            </svg>
          </Link>
        </li>
        {RIGHT.map(tab)}
      </ul>
    </nav>
  );
}
