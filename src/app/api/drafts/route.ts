import { createBufferDraft, listBufferChannels } from "@/lib/buffer";
import {
  isBufferId,
  isDraftPlatform,
  isYouTubeVisibility,
  MAX_CAPTION_LENGTH,
  MAX_YOUTUBE_TITLE_LENGTH,
  type YouTubeDraftDetails,
  type DraftResult,
} from "@/lib/drafts";
import { isLocalBrowserRequest } from "@/lib/local-request";

export async function POST(request: Request) {
  if (!isLocalBrowserRequest(request)) {
    return Response.json({ error: "Open the scheduler on localhost to save drafts." }, { status: 403 });
  }

  const input: unknown = await request.json().catch(() => null);
  if (!input || typeof input !== "object") {
    return Response.json({ error: "Choose a video and at least one destination." }, { status: 400 });
  }

  const { organizationId, assetId, channelIds, caption, youtubeTitle, youtubePrivacy } = input as Record<string, unknown>;
  if (!isBufferId(organizationId) || !isBufferId(assetId)
    || !Array.isArray(channelIds) || !channelIds.length || !channelIds.every(isBufferId)
    || typeof caption !== "string" || caption.length > MAX_CAPTION_LENGTH) {
    return Response.json({ error: "Choose a video, at least one destination, and a valid caption." }, { status: 400 });
  }

  const groups = await listBufferChannels().catch(() => null);
  if (!groups) {
    return Response.json({ error: "Couldn’t verify your Buffer channels. Try again." }, { status: 502 });
  }

  const group = groups.find(({ organization }) => organization.id === organizationId);
  const selectedIds = [...new Set(channelIds)];
  const destinations = group?.channels.flatMap(({ id, service }) =>
    selectedIds.includes(id) && isDraftPlatform(service) ? [{ id, service }] : [],
  );
  if (!destinations || destinations.length !== selectedIds.length) {
    return Response.json({ error: "Some destinations are unavailable. Refresh the page and try again." }, { status: 400 });
  }

  let youtube: YouTubeDraftDetails | undefined;
  if (destinations.some(({ service }) => service === "youtube")) {
    const title = typeof youtubeTitle === "string" ? youtubeTitle.trim() : "";
    if (!title || title.length > MAX_YOUTUBE_TITLE_LENGTH || !isYouTubeVisibility(youtubePrivacy)) {
      return Response.json({ error: "Enter a YouTube title of up to 100 characters and choose a visibility." }, { status: 400 });
    }
    youtube = { title, privacy: youtubePrivacy };
  }

  const results = await Promise.all(destinations.map(async ({ id, service }): Promise<DraftResult> => {
    try {
      const post = await createBufferDraft(service, id, assetId, caption, youtube);
      return { channelId: id, status: "saved", postId: post.id };
    } catch {
      return { channelId: id, status: "unverified" };
    }
  }));
  return Response.json({ results });
}
