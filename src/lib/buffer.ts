import { Buffer } from "node:buffer";
import { env } from "node:process";
import { isBufferId, isDraftPlatform, type DraftOrganization, type DraftPlatform, type YouTubeDraftDetails } from "./drafts.ts";

type BufferOrganization = {
  id: string;
  name: string;
};

export type BufferChannel = {
  id: string;
  name: string;
  service: string;
  type: string;
};

type BufferResponseError = {
  message?: string;
  errors?: { message: string }[];
};

export async function bufferRequest<T>(url: string, options: RequestInit): Promise<T> {
  const key = env.BUFFER_API_KEY?.trim();
  if (!key) throw new Error("BUFFER_API_KEY is missing.");

  const headers = new Headers(options.headers);
  headers.set("Authorization", `Bearer ${key}`);

  const response = await fetch(url, {
    ...options,
    headers,
    redirect: "error",
    cache: "no-store",
  });

  const result = (await response.json().catch(() => null)) as (T & BufferResponseError) | null;
  if (!response.ok) {
    const message = result?.message ?? result?.errors?.[0]?.message ?? response.statusText;
    throw new Error(`Buffer HTTP ${response.status}: ${message.replaceAll(key, "[redacted]")}`);
  }
  if (!result) throw new Error("Buffer returned an empty or invalid JSON response.");
  return result;
}

export async function bufferQuery<T>(query: string, variables: Record<string, unknown> = {}) {
  const result = await bufferRequest<{ data?: T; errors?: { message: string }[] }>(
    "https://api.buffer.com",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query, variables }),
      signal: AbortSignal.timeout(15_000),
    },
  );

  if (result.errors?.length || !result.data) {
    const message = result.errors?.map((error) => error.message).join(" | ") || "Buffer returned no data.";
    const key = env.BUFFER_API_KEY?.trim();
    throw new Error(key ? message.replaceAll(key, "[redacted]") : message);
  }
  return result.data;
}

export async function listBufferChannels() {
  const { account } = await bufferQuery<{ account: { organizations: BufferOrganization[] } }>(
    "query Organizations { account { organizations { id name } } }",
  );

  return Promise.all(
    account.organizations.map(async (organization) => {
      const { channels } = await bufferQuery<{ channels: BufferChannel[] }>(
        `query Channels($input: ChannelsInput!) {
          channels(input: $input) { id name service type }
        }`,
        { input: { organizationId: organization.id } },
      );
      return { organization, channels };
    }),
  );
}

export function getDraftOrganizations(
  groups: Awaited<ReturnType<typeof listBufferChannels>>,
): DraftOrganization[] {
  return groups.flatMap(({ organization, channels }) => {
    const eligible = channels.flatMap(({ id, name, service }) =>
      isDraftPlatform(service) ? [{ id, name, service }] : [],
    );
    return eligible.length ? [{ ...organization, channels: eligible }] : [];
  });
}

export const bufferPostFields = "id status dueAt sentAt externalLink error { message }";

export type BufferPost = {
  id: string;
  status: string;
  dueAt: string | null;
  sentAt: string | null;
  externalLink: string | null;
  error: { message: string } | null;
};

export async function createBufferPost(input: Record<string, unknown>) {
  const result = await bufferQuery<{ createPost: { post?: BufferPost; message?: string } }>(
    `mutation CreatePost($input: CreatePostInput!) {
      createPost(input: $input) {
        ... on PostActionSuccess { post { ${bufferPostFields} } }
        ... on MutationError { message }
      }
    }`,
    { input },
  );
  if (!result.createPost.post) {
    throw new Error(result.createPost.message ?? "Buffer did not return a post.");
  }
  return result.createPost.post;
}

export async function createBufferDraft(
  service: DraftPlatform,
  channelId: string,
  assetId: string,
  caption: string,
  youtube?: YouTubeDraftDetails,
) {
  let metadata: Record<string, unknown>;
  switch (service) {
    case "youtube":
      if (!youtube) throw new Error("YouTube draft details are required.");
      metadata = { youtube: { ...youtube, type: "short", categoryId: "22" } };
      break;
    case "instagram":
      metadata = { instagram: { type: "reel", shouldShareToFeed: true } };
      break;
    case "tiktok":
      metadata = { tiktok: {} };
      break;
  }

  const post = await createBufferPost({
    channelId,
    assets: [{ video: { id: assetId } }],
    schedulingType: "automatic",
    mode: "addToQueue",
    saveToDraft: true,
    text: caption,
    metadata,
  });
  if (post.status !== "draft") throw new Error("Buffer did not confirm the draft.");
  return post;
}

export async function uploadBufferVideo(
  body: Blob | ReadableStream<Uint8Array>,
  { filename, size, organizationId }: { filename: string; size: number; organizationId: string },
) {
  const encode = (value: string) => Buffer.from(value).toString("base64");
  const options: RequestInit & { duplex: "half" } = {
    method: "POST",
    headers: {
      "Content-Type": "application/offset+octet-stream",
      "Content-Length": String(size),
      "Tus-Resumable": "1.0.0",
      "Upload-Length": String(size),
      "Upload-Metadata": `filename ${encode(filename)},organizationId ${encode(organizationId)}`,
    },
    body,
    duplex: "half",
    signal: AbortSignal.timeout(600_000),
  };
  const upload = await bufferRequest<{ id: string; status: string }>(
    "https://uploads.buffer.com/uploads",
    options,
  );
  if (upload.status !== "ready" || !isBufferId(upload.id)) {
    throw new Error("Buffer did not return a ready video asset.");
  }
  return { assetId: upload.id, status: upload.status };
}

type BufferVideoPost = BufferPost & {
  text: string;
  createdAt: string;
  allowedActions: string[];
  channel: Pick<BufferChannel, "name" | "service">;
  schedulingType: string | null;
  metadata: { title?: string | null; privacy?: string | null } | null;
  assets: { id: string | null; type: string; status?: string }[];
};

const videoPostFields = `
  ${bufferPostFields}
  text createdAt allowedActions schedulingType
  channel { name service }
  metadata { ... on YoutubePostMetadata { title privacy } }
  assets { id type ... on VideoAsset { status } }
`;

export async function listBufferVideoPosts(
  organizationId: string,
  channelIds: string[],
  statuses: ("draft" | "scheduled")[] = ["draft", "scheduled"],
) {
  const input = {
    organizationId,
    filter: { channelIds, status: statuses },
    sort: [{ field: "createdAt", direction: "desc" }],
  };
  const { posts } = await bufferQuery<{ posts: { edges: { node: BufferVideoPost }[] } }>(
    `query DashboardVideoPosts($input: PostsInput!) {
      posts(first: 20, input: $input) { edges { node { ${videoPostFields} } } }
    }`,
    { input },
  );
  return posts.edges
    .map(({ node }) => node)
    .filter((post) => post.assets.some(({ type }) => type === "video"));
}

export async function getBufferVideoPost(id: string) {
  const { post } = await bufferQuery<{ post: BufferVideoPost }>(
    `query DashboardVideoPost($input: PostInput!) {
      post(input: $input) { ${videoPostFields} }
    }`,
    { input: { id } },
  );
  return post;
}

export function canScheduleBufferDraft(post: BufferVideoPost) {
  return post.status === "draft"
    && isDraftPlatform(post.channel.service)
    && post.schedulingType === "automatic"
    && post.allowedActions.includes("updatePostSchedule")
    && post.assets.some(({ type, status }) => type === "video" && status === "ready");
}

export async function scheduleBufferDraft(id: string, dueAt: string) {
  const { editPost } = await bufferQuery<{ editPost: { post?: BufferPost } }>(
    `mutation ScheduleExistingDraft($input: EditPostInput!) {
      editPost(input: $input) { ... on PostActionSuccess { post { ${bufferPostFields} } } }
    }`,
    { input: { id, dueAt, mode: "customScheduled", saveToDraft: false } },
  );
  return editPost.post;
}

export function canDeleteBufferDraft(post: BufferVideoPost) {
  return post.status === "draft"
    && isDraftPlatform(post.channel.service)
    && post.allowedActions.includes("deletePost")
    && post.assets.some(({ type }) => type === "video");
}

export async function deleteBufferDraft(id: string) {
  const { deletePost } = await bufferQuery<{ deletePost: { id?: string } }>(
    `mutation DeleteExistingDraft($input: DeletePostInput!) {
      deletePost(input: $input) { ... on DeletePostSuccess { id } }
    }`,
    { input: { id } },
  );
  return deletePost.id === id;
}

export async function getBufferThumbnails(organizationId: string, ids: string[]) {
  if (ids.length === 0) return new Map<string, string>();

  type Thumbnail = { id: string; status: string; thumbnail?: string };
  const { assets } = await bufferQuery<{ assets: { edges: { node: Thumbnail }[] } }>(
    `query DashboardThumbnails($input: AssetsInput!) {
      assets(input: $input) {
        edges { node { id status ... on VideoAsset { thumbnail } } }
      }
    }`,
    { input: { organizationId, ids } },
  );

  return new Map(assets.edges.flatMap(({ node }) =>
    node.status === "ready" && node.thumbnail?.startsWith("https://") ? [[node.id, node.thumbnail]] : [],
  ));
}
