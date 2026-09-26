"use client";
/**
 * Settings -> AI-written notifications (v2 §9.5): on/off, language, and a
 * preview of the morning and evening text from your current data.
 */
import { useState, useTransition } from "react";
import { previewNotification, saveNotificationPrefs, sendPreviewPush, type Preview } from "@/lib/actions/notifyPrefs";
import { ActionForm } from "@/components/ActionForm";
import { callAction } from "@/components/callAction";
import { SubmitButton } from "@/components/SubmitButton";
import { Button, Field, FormError, Select } from "@/components/ui";

export function AiNotifications({ enabled, language }: { enabled: boolean; language: string }) {
  const [saved, setSaved] = useState(false);
  return (
    <div className="flex flex-col gap-5">
      <ActionForm
        action={saveNotificationPrefs}
        onSuccess={() => setSaved(true)}
        actions={
          <div className="flex items-center gap-3">
            <SubmitButton variant="secondary">Save</SubmitButton>
            {saved ? <span className="text-sm text-calm">Saved.</span> : null}
          </div>
        }
      >
        <label className="flex min-h-12 cursor-pointer items-start gap-3 rounded-lg border border-rule px-4 py-3">
          <input type="checkbox" name="ai_notifications" defaultChecked={enabled} className="mt-1 accent-[var(--accent)]" onChange={() => setSaved(false)} />
          <span>
            <span className="block font-medium">AI-written notifications</span>
            <span className="block text-sm text-ink-2">
              Morning, plan and evening messages worded from your real data. Off means the standard texts and no AI calls.
            </span>
          </span>
        </label>
        <Field label="Notification language" htmlFor="notification_language">
          <Select id="notification_language" name="notification_language" defaultValue={language} onChange={() => setSaved(false)}>
            <option value="auto">Auto (the language you write in)</option>
            <option value="en">English</option>
            <option value="tr">Türkçe</option>
          </Select>
        </Field>
      </ActionForm>

      <div className="grid gap-3">
        <PreviewButton kind="morning" label="Preview the morning notification" />
        <PreviewButton kind="evening" label="Preview the evening notification" />
      </div>

      <p className="text-sm text-ink-3">
        Notification text appears on your lock screen. To hide it, set Shipped&apos;s previews to &lsquo;When unlocked&rsquo; in iOS Settings →
        Notifications.
      </p>
    </div>
  );
}

function PreviewButton({ kind, label }: { kind: "morning" | "evening"; label: string }) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const show = () =>
    startTransition(async () => {
      setError(null);
      setMessage(null);
      const r = await callAction(() => previewNotification(kind));
      if (!r.ok) return setError(r.message);
      setPreview(r.data);
    });
  const send = () =>
    startTransition(async () => {
      if (!preview) return;
      setError(null);
      const r = await callAction(() => sendPreviewPush({ title: preview.title, body: preview.body }));
      if (!r.ok) return setError(r.message);
      setMessage("Sent. Check your phone.");
    });

  return (
    <div className="flex flex-col gap-2">
      <Button variant="secondary" onClick={show} disabled={pending}>
        {pending && !preview ? "Writing…" : label}
      </Button>
      {preview ? (
        <div className="rounded-lg border border-rule bg-paper-2 px-4 py-3">
          <p className="text-xs text-ink-3">{preview.source === "ai" ? "AI-written" : preview.source === "skipped" ? "Would be skipped" : "Standard text"}</p>
          <p className="font-medium">{preview.title}</p>
          <p className="text-[15px] text-ink-2">{preview.body}</p>
          {preview.note ? <p className="mt-1 text-sm text-ink-3">{preview.note}</p> : null}
          <Button variant="quiet" className="mt-1 min-h-10 px-0 text-sm" onClick={send} disabled={pending}>
            Send as test push
          </Button>
          {message ? <p className="text-sm text-calm">{message}</p> : null}
        </div>
      ) : null}
      <FormError message={error} />
    </div>
  );
}
