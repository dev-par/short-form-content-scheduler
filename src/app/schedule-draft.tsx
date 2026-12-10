"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";

const localTimeFormat = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "long",
});

export function ScheduleDraft({ postId }: { postId: string }) {
  const router = useRouter();
  const sending = useRef(false);
  const [open, setOpen] = useState(false);
  const [localTime, setLocalTime] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [scheduled, setScheduled] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current) return;

    const requested = new Date(localTime);
    if (!Number.isFinite(requested.getTime()) || requested.getTime() <= Date.now()) {
      setError("Choose a publish time in the future.");
      return;
    }
    const wallTime = new Date(requested.getTime() - requested.getTimezoneOffset() * 60_000);
    if (wallTime.toISOString().slice(0, 16) !== localTime) {
      setError("That local time falls in a daylight saving time gap. Choose a different time.");
      return;
    }

    sending.current = true;
    setPending(true);
    setError("");
    try {
      const response = await fetch(`/api/drafts/${postId}/schedule`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dueAt: requested.toISOString() }),
      });
      const data = (await response.json()) as { dueAt?: string; status?: string; error?: string };
      if (response.ok && data.status === "scheduled" && data.dueAt) {
        setScheduled(data.dueAt);
        router.refresh();
      } else {
        setError(data.error ?? "Couldn’t confirm the publish time. Check the post in Buffer.");
      }
    } catch {
      setError("Couldn’t confirm the publish time. Check the post in Buffer.");
    } finally {
      setPending(false);
      sending.current = false;
    }
  }

  if (scheduled) {
    return <p role="status">Scheduled for {localTimeFormat.format(new Date(scheduled))}.</p>;
  }
  if (!open) {
    return <button className="schedule-toggle" type="button" onClick={() => setOpen(true)}>Schedule</button>;
  }

  const chosen = new Date(localTime);

  return (
    <form className="schedule-form" onSubmit={submit}>
      <label className="draft-field">
        <span className="field-label">Publish time</span>
        <input type="datetime-local" required value={localTime} disabled={pending}
          onChange={({ currentTarget }) => setLocalTime(currentTarget.value)} />
      </label>
      {Number.isFinite(chosen.getTime()) && (
        <p className="field-hint">Buffer will publish on {localTimeFormat.format(chosen)}.</p>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="composer-actions">
        <button type="submit" disabled={pending}>{pending ? "Scheduling…" : "Schedule post"}</button>
        <button className="secondary-action" type="button" disabled={pending}
          onClick={() => { setError(""); setOpen(false); }}>Cancel</button>
      </div>
    </form>
  );
}
