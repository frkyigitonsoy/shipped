"use client";
/**
 * The bottom tab bar. It's a Client Component only because it highlights the
 * current tab, which needs the URL in the browser (usePathname).
 *
 * It sits above the iPhone's home indicator thanks to env(safe-area-inset-bottom).
 */
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cx } from "./ui";

const TABS = [
  { href: "/", label: "Today" },
  { href: "/tracks", label: "Tracks" },
  { href: "/log", label: "Log" },
  { href: "/review", label: "Review" },
  { href: "/settings", label: "Settings" },
] as const;

export function Nav() {
  const pathname = usePathname();
  const isActive = (href: string) => (href === "/" ? pathname === "/" : pathname.startsWith(href));

  return (
    <nav
      aria-label="Main"
      className="fixed inset-x-0 bottom-0 z-20 border-t border-rule bg-paper/95 backdrop-blur pb-[env(safe-area-inset-bottom)]"
    >
      <ul className="mx-auto flex max-w-xl">
        {TABS.map((tab) => (
          <li key={tab.href} className="flex-1">
            <Link
              href={tab.href}
              aria-current={isActive(tab.href) ? "page" : undefined}
              className={cx(
                "flex min-h-14 items-center justify-center text-[13px] font-medium tracking-wide",
                isActive(tab.href) ? "text-ink" : "text-ink-3",
              )}
            >
              {tab.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
