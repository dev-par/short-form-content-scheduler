export const MAX_VIDEO_BYTES = 100_000_000;
export const MAX_CAPTION_LENGTH = 2200;
export const MAX_YOUTUBE_TITLE_LENGTH = 100;
export const youtubeVisibilities = ["public", "unlisted", "private"] as const;
export type YouTubeVisibility = typeof youtubeVisibilities[number];
export type YouTubeDraftDetails = { title: string; privacy: YouTubeVisibility };

export function isYouTubeVisibility(value: unknown): value is YouTubeVisibility {
  return youtubeVisibilities.some((visibility) => visibility === value);
}

export const draftPlatforms = {
  instagram: "Instagram Reels",
  tiktok: "TikTok",
  youtube: "YouTube Shorts",
} as const;

export type DraftPlatform = keyof typeof draftPlatforms;

export type DraftChannel = {
  id: string;
  name: string;
  service: DraftPlatform;
};

export type DraftOrganization = {
  id: string;
  name: string;
  channels: DraftChannel[];
};

export type DraftResult =
  | { channelId: string; status: "saved"; postId: string }
  | { channelId: string; status: "unverified" };

export function isDraftPlatform(value: unknown): value is DraftPlatform {
  return typeof value === "string" && Object.hasOwn(draftPlatforms, value);
}

export function isBufferId(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{24}$/i.test(value);
}
