"use client";
/**
 * The settings form. Times are wall-clock times in your time zone (ADR 0009);
 * the scheduler turns them into UTC instants every day.
 */
import { useState } from "react";
import { saveSettings } from "@/lib/actions/settings";
import { ActionForm } from "@/components/ActionForm";
import { SubmitButton } from "@/components/SubmitButton";
import { Field, Input, Select, Textarea } from "@/components/ui";
import type { Settings } from "@/lib/viewer";

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const hhmm = (t: string) => t.slice(0, 5); // Postgres sends "09:00:00"; <input type="time"> wants "09:00"

export function SettingsForm({ settings, timeZones }: { settings: Settings; timeZones: string[] }) {
  const [saved, setSaved] = useState(false);

  return (
    <ActionForm
      action={saveSettings}
      onSuccess={() => {
        setSaved(true);
        window.setTimeout(() => setSaved(false), 3000);
      }}
      actions={
        <div className="flex items-center gap-4">
          <SubmitButton>Save settings</SubmitButton>
          {saved ? <p role="status" className="text-[15px] text-calm">Saved.</p> : null}
        </div>
      }
    >
      <Field label="Time zone" htmlFor="timezone">
        <Select id="timezone" name="timezone" defaultValue={settings.timezone}>
          {timeZones.map((tz) => (
            <option key={tz} value={tz}>
              {tz.replaceAll("_", " ")}
            </option>
          ))}
        </Select>
      </Field>

      <div className="grid grid-cols-2 gap-3">
        <Field label="Morning prompt" htmlFor="morning_time">
          <Input id="morning_time" name="morning_time" type="time" required defaultValue={hhmm(settings.morning_time)} />
        </Field>
        <Field label="Evening log prompt" htmlFor="evening_time">
          <Input id="evening_time" name="evening_time" type="time" required defaultValue={hhmm(settings.evening_time)} />
        </Field>
        <Field label="Weekly review on" htmlFor="review_dow">
          <Select id="review_dow" name="review_dow" defaultValue={String(settings.review_dow)}>
            {DAYS.map((d, i) => (
              <option key={d} value={i}>
                {d}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="at" htmlFor="review_time">
          <Input id="review_time" name="review_time" type="time" required defaultValue={hhmm(settings.review_time)} />
        </Field>
      </div>

      <Field label="Active tracks, at most" htmlFor="max_active_tracks" hint="Adding a track beyond this asks you to archive one first.">
        <Select id="max_active_tracks" name="max_active_tracks" defaultValue={String(settings.max_active_tracks)}>
          {[1, 2, 3, 4, 5, 6].map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </Select>
      </Field>

      <Field label="Your forgiveness line" htmlFor="forgiveness_line" hint="Shown in large type when you press I'm stuck.">
        <Textarea id="forgiveness_line" name="forgiveness_line" required rows={3} defaultValue={settings.forgiveness_line} />
      </Field>

      <Field label="Your name" htmlFor="display_name" hint="Used in the weekly email's subject: “Yiğit's week — …”.">
        <Input id="display_name" name="display_name" autoComplete="given-name" defaultValue={settings.display_name ?? ""} />
      </Field>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Accountability partner" htmlFor="partner_name">
          <Input id="partner_name" name="partner_name" defaultValue={settings.partner_name ?? ""} />
        </Field>
        <Field label="Partner's email" htmlFor="partner_email" hint="Gets your week every Sunday evening.">
          <Input id="partner_email" name="partner_email" type="email" inputMode="email" defaultValue={settings.partner_email ?? ""} />
        </Field>
      </div>
    </ActionForm>
  );
}
