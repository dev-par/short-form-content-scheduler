"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";

export function DeleteDraft({ postId }: { postId: string }) {
  const router = useRouter();
  const deleting = useRef(false);
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [deleted, setDeleted] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (deleting.current) return;

    deleting.current = true;
    setPending(true);
    setError("");
    try {
      const response = await fetch(`/api/drafts/${postId}`, { method: "DELETE" });
      const result = (await response.json()) as { postId?: string; error?: string };
      if (response.ok && result.postId === postId) {
        setDeleted(true);
      } else {
        setError(result.error ?? "Couldn’t confirm deletion. Check the draft in Buffer.");
      }
    } catch {
      setError("Couldn’t confirm deletion. Check the draft in Buffer.");
    } finally {
      setPending(false);
      deleting.current = false;
      router.refresh();
    }
  }

  if (deleted) return <p className="field-hint" role="status">Draft deleted.</p>;
  if (!confirming) {
    return <button className="schedule-toggle danger-action" type="button"
      onClick={() => setConfirming(true)}>Delete draft</button>;
  }

  return (
    <form className="delete-draft-form" onSubmit={submit}>
      <p className="field-hint">Delete this draft from Buffer?</p>
      {error && <p role="alert">{error}</p>}
      <div className="composer-actions">
        <button className="danger-action" type="submit" disabled={pending}>{pending ? "Deleting…" : "Delete draft"}</button>
        <button className="secondary-action" type="button" disabled={pending}
          onClick={() => { setConfirming(false); setError(""); }}>Cancel</button>
      </div>
    </form>
  );
}
