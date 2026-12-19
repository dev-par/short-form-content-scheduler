"use client";

import Image from "next/image";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  draftPlatforms,
  isYouTubeVisibility,
  MAX_CAPTION_LENGTH,
  MAX_VIDEO_BYTES,
  MAX_YOUTUBE_TITLE_LENGTH,
  youtubeVisibilities,
  type DraftOrganization,
  type DraftResult,
  type YouTubeVisibility,
} from "@/lib/drafts";

type VideoSelection = { file: File; preview: string };
type Thumbnail = { source: string; width: number; height: number };
type UploadedAsset = { assetId: string; organizationId: string };
type UploadResponse = { assetId?: string; error?: string };
type DraftResponse = { results?: DraftResult[]; error?: string };

export function DraftComposer({ organizations }: { organizations: DraftOrganization[] }) {
  const router = useRouter();
  const [organizationId, setOrganizationId] = useState(organizations[0].id);
  const [video, setVideo] = useState<VideoSelection | null>(null);
  const [thumbnail, setThumbnail] = useState<Thumbnail | null>(null);
  const [dimensions, setDimensions] = useState<{ width: number; height: number } | null>(null);
  const [asset, setAsset] = useState<UploadedAsset | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [caption, setCaption] = useState("");
  const [youtubeTitle, setYouTubeTitle] = useState("");
  const [youtubePrivacy, setYouTubePrivacy] = useState<YouTubeVisibility>("public");
  const [phase, setPhase] = useState<"uploading" | "saving" | null>(null);
  const [error, setError] = useState("");
  const [results, setResults] = useState<DraftResult[] | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const submitting = useRef(false);

  const organization = organizations.find(({ id }) => id === organizationId) ?? organizations[0];
  const youtubeSelected = organization.channels.some(({ id, service }) =>
    service === "youtube" && selectedIds.includes(id),
  );
  const needsYouTubeTitle = youtubeSelected && !youtubeTitle.trim();
  const preview = video?.preview;
  useEffect(() => {
    if (preview) return () => URL.revokeObjectURL(preview);
  }, [preview]);

  function selectFile(file: File | undefined) {
    setDimensions(null);
    setThumbnail(null);
    setAsset(null);
    setVideo(null);
    setError("");
    if (!file) return;
    if (!/\.mp4$/i.test(file.name) || !file.size || file.size > MAX_VIDEO_BYTES) {
      setError("Choose a nonempty MP4 of 100 MB or less.");
      if (fileInput.current) fileInput.current.value = "";
      return;
    }
    setVideo({ file, preview: URL.createObjectURL(file) });
  }

  function reset() {
    selectFile(undefined);
    if (fileInput.current) fileInput.current.value = "";
    setSelectedIds([]);
    setCaption("");
    setYouTubeTitle("");
    setYouTubePrivacy("public");
    setResults(null);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!video || !selectedIds.length || needsYouTubeTitle || results || submitting.current) return;

    submitting.current = true;
    setError("");
    try {
      let assetId = asset?.organizationId === organization.id ? asset.assetId : undefined;
      if (!assetId) {
        setPhase("uploading");
        const response = await fetch("/api/drafts/upload", {
          method: "POST",
          headers: {
            "Content-Type": "video/mp4",
            "X-Organization-ID": organization.id,
            "X-Video-Name": encodeURIComponent(video.file.name),
          },
          body: video.file,
        });
        const data = (await response.json()) as UploadResponse;
        if (!response.ok || typeof data.assetId !== "string") {
          setError(data.error ?? "Couldn’t upload the video. Try again.");
          return;
        }
        assetId = data.assetId;
        setAsset({ assetId, organizationId: organization.id });
      }

      setPhase("saving");
      try {
        const response = await fetch("/api/drafts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            organizationId: organization.id,
            assetId,
            channelIds: selectedIds,
            caption,
            ...(youtubeSelected && { youtubeTitle, youtubePrivacy }),
          }),
        });
        const data = (await response.json()) as DraftResponse;
        if (!response.ok && typeof data.error === "string") {
          setError(data.error);
          return;
        }
        if (!response.ok || !Array.isArray(data.results)) throw new Error("Draft results unavailable.");
        setResults(data.results);
        router.refresh();
      } catch {
        setResults(selectedIds.map((channelId) => ({ channelId, status: "unverified" })));
      }
    } catch {
      setError("Couldn’t upload the video. Check your connection and try again.");
    } finally {
      setPhase(null);
      submitting.current = false;
    }
  }

  const showQualityWarning = dimensions && (
    dimensions.width < 1080 || dimensions.height < 1920 || dimensions.width * 16 !== dimensions.height * 9
  );

  return (
    <section className="composer" aria-labelledby="composer-title">
      <h2 id="composer-title">New draft</h2>
      <form onSubmit={submit}>
        <fieldset disabled={Boolean(phase || results)} className="composer-fields" aria-label="Draft details">
          <div className="composer-media">
            <label className="field-label" htmlFor="draft-video">Video</label>
            <div className="video-previews">
              <div className="video-preview">
                {video ? (
                  <video
                    key={video.preview}
                    src={video.preview}
                    aria-label="Draft video preview"
                    controls
                    playsInline
                    preload="auto"
                    onLoadedMetadata={({ currentTarget }) => setDimensions({
                      width: currentTarget.videoWidth,
                      height: currentTarget.videoHeight,
                    })}
                    onLoadedData={({ currentTarget }) => setThumbnail(previewThumbnail(currentTarget))}
                  />
                ) : <span>9:16</span>}
              </div>
              {thumbnail && (
                <figure className="composer-thumbnail">
                  <Image src={thumbnail.source} alt="First frame of the selected video" width={thumbnail.width}
                    height={thumbnail.height} unoptimized />
                  <figcaption className="field-hint">First-frame preview</figcaption>
                </figure>
              )}
            </div>
            <input
              ref={fileInput}
              id="draft-video"
              type="file"
              accept=".mp4,video/mp4"
              onChange={({ currentTarget }) => selectFile(currentTarget.files?.[0])}
            />
            <p className="field-hint" aria-live="polite">
              {dimensions
                ? `${dimensions.width}×${dimensions.height}${showQualityWarning ? " · For best results, export at 1080×1920 (9:16)." : ""}`
                : "MP4 · Up to 100 MB"}
            </p>
          </div>
          <div className="composer-details">
            {organizations.length > 1 && (
              <label className="draft-field">
                <span className="field-label">Buffer organization</span>
                <select value={organization.id} onChange={({ currentTarget }) => {
                  setOrganizationId(currentTarget.value);
                  setSelectedIds([]);
                }}>
                  {organizations.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
                </select>
              </label>
            )}
            <fieldset className="draft-destinations">
              <legend className="field-label">Destinations</legend>
              {organization.channels.map(({ id, name, service }) => (
                <label key={id} className="destination-option">
                  <input
                    type="checkbox"
                    checked={selectedIds.includes(id)}
                    onChange={({ currentTarget }) => {
                      const checked = currentTarget.checked;
                      setSelectedIds((ids) => checked ? [...ids, id] : ids.filter((match) => match !== id));
                    }}
                  />
                  <span>{draftPlatforms[service]}</span>
                  <span className="destination-name">@{name.replace(/^@/, "")}</span>
                </label>
              ))}
            </fieldset>
            {youtubeSelected && (
              <>
                <label className="draft-field">
                  <span className="field-label">YouTube title</span>
                  <input type="text" required value={youtubeTitle} maxLength={MAX_YOUTUBE_TITLE_LENGTH}
                    onChange={({ currentTarget }) => setYouTubeTitle(currentTarget.value)} />
                </label>
                <label className="draft-field">
                  <span className="field-label">YouTube visibility when published</span>
                  <select value={youtubePrivacy} onChange={({ currentTarget }) => {
                    if (isYouTubeVisibility(currentTarget.value)) setYouTubePrivacy(currentTarget.value);
                  }}>
                    {youtubeVisibilities.map((visibility) => <option key={visibility} value={visibility}>
                      {visibility[0].toUpperCase() + visibility.slice(1)}
                    </option>)}
                  </select>
                </label>
              </>
            )}
            <label className="draft-field">
              <span className="field-label">Caption <span className="field-hint">(optional)</span></span>
              <textarea value={caption} maxLength={MAX_CAPTION_LENGTH} rows={4}
                onChange={({ currentTarget }) => setCaption(currentTarget.value)} />
            </label>
          </div>
        </fieldset>
        {error && <p className="draft-feedback" role="alert">{error}</p>}
        {phase && <p className="draft-feedback" role="status">
          {phase === "uploading" ? "Uploading video to Buffer…" : "Saving drafts…"}
        </p>}
        {results && (
          <div className="draft-feedback" role="status">
            <ul className="draft-results">
              {results.map(({ channelId, status }) => {
                const channel = organization.channels.find(({ id }) => id === channelId);
                return (
                  <li key={channelId}>
                    <strong>{channel ? draftPlatforms[channel.service] : "Destination"}</strong>
                    <span>{status === "saved" ? "Draft saved" : "Couldn’t confirm draft"}</span>
                  </li>
                );
              })}
            </ul>
            {results.some(({ status }) => status === "unverified") && <p>Check the destination in Buffer before trying again.</p>}
            <a href="https://publish.buffer.com/">Open Buffer</a>
          </div>
        )}
        <div className="composer-actions">
          {results
            ? <button type="button" onClick={reset}>Start a new draft</button>
            : <button type="submit" disabled={!video || !selectedIds.length || needsYouTubeTitle || Boolean(phase)}>Save drafts</button>}
        </div>
      </form>
    </section>
  );
}

function previewThumbnail(video: HTMLVideoElement): Thumbnail | null {
  const { videoWidth, videoHeight } = video;
  if (!videoWidth || !videoHeight) return null;
  const scale = Math.min(1, 480 / Math.max(videoWidth, videoHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(videoWidth * scale));
  canvas.height = Math.max(1, Math.round(videoHeight * scale));

  const context = canvas.getContext("2d");
  if (!context) return null;
  context.drawImage(video, 0, 0, canvas.width, canvas.height);
  return { source: canvas.toDataURL("image/jpeg", 0.85), width: canvas.width, height: canvas.height };
}
