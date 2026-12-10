export const MAX_VIDEO_BYTES = 100_000_000;
export const MAX_CAPTION_LENGTH = 2200;

export const draftPlatforms = {
  instagram: "Instagram Reels",
  tiktok: "TikTok",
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
  return value === "instagram" || value === "tiktok";
}

export function isBufferId(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{24}$/i.test(value);
}
