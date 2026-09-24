/**
 * Small, shared building blocks for forms and pages.
 *
 * Design rules (spec §9.8): calm and grown-up. Hairline rules instead of
 * shadows, one accent colour for the one thing to press, and tap targets of
 * at least 48 px because this is used one-handed on a phone.
 *
 * These are plain components (no 'use client'), so they work in both Server
 * and Client Components.
 */
import type { ComponentProps, ReactNode } from "react";

export const cx = (...classes: (string | false | null | undefined)[]) => classes.filter(Boolean).join(" ");

const buttonBase =
  "inline-flex min-h-12 items-center justify-center gap-2 rounded-lg px-5 text-[15px] font-medium transition-colors disabled:opacity-50 disabled:pointer-events-none select-none";

export const buttonStyles = {
  primary: cx(buttonBase, "bg-accent text-accent-ink active:brightness-95"),
  secondary: cx(buttonBase, "border border-rule text-ink active:bg-paper-2"),
  quiet: cx(buttonBase, "px-3 text-ink-2 active:text-ink"),
};

export function Button({
  variant = "primary",
  className,
  ...props
}: ComponentProps<"button"> & { variant?: keyof typeof buttonStyles }) {
  return <button type="button" className={cx(buttonStyles[variant], className)} {...props} />;
}

const fieldBase =
  "w-full rounded-lg border border-rule bg-paper-2 px-3.5 text-ink placeholder:text-ink-3 focus:border-ink-2 focus:outline-none";

export function Input({ className, ...props }: ComponentProps<"input">) {
  return <input className={cx(fieldBase, "min-h-12", className)} {...props} />;
}

export function Textarea({ className, ...props }: ComponentProps<"textarea">) {
  return <textarea className={cx(fieldBase, "min-h-24 py-3 leading-relaxed", className)} {...props} />;
}

export function Select({ className, ...props }: ComponentProps<"select">) {
  return <select className={cx(fieldBase, "min-h-12 appearance-none", className)} {...props} />;
}

/** A label, the control, and an optional hint underneath. */
export function Field({ label, hint, htmlFor, children }: { label: string; hint?: ReactNode; htmlFor?: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={htmlFor} className="text-sm font-medium text-ink-2">
        {label}
      </label>
      {children}
      {hint ? <p className="text-sm text-ink-3">{hint}</p> : null}
    </div>
  );
}

/** The message from a failed server action, shown where the eye already is. */
export function FormError({ message }: { message?: string | null }) {
  if (!message) return null;
  return (
    <p role="alert" className="rounded-lg border border-accent/40 bg-accent/5 px-3.5 py-2.5 text-[15px] text-ink">
      {message}
    </p>
  );
}

/** Page title in the display serif, with an optional line underneath. */
export function PageHeader({ title, subtitle, children }: { title: string; subtitle?: ReactNode; children?: ReactNode }) {
  return (
    <header className="flex items-end justify-between gap-4 pb-6 pt-2">
      <div>
        <h1 className="font-serif text-[34px] leading-tight tracking-[-0.01em]">{title}</h1>
        {subtitle ? <p className="mt-1 text-[15px] text-ink-2">{subtitle}</p> : null}
      </div>
      {children}
    </header>
  );
}

/** A section with a small heading and a hairline above it. */
export function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="border-t border-rule pt-4 pb-8">
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <h2 className="text-[15px] font-semibold text-ink">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}
