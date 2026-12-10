import { bufferQuery, listBufferChannels } from "@/lib/buffer";
import type { CalendarPost } from "@/lib/calendar";

type BufferCalendarPost = {
  id: string;
  channelId: string;
  text: string;
  status: "scheduled" | "sent";
  dueAt: string | null;
  sentAt: string | null;
  schedulingType: string | null;
  notificationStatus: string | null;
  externalLink: string | null;
  metadata: { title?: string } | null;
};

type DatedPostFilter = {
  channelIds: string[];
  status: ("sent" | "scheduled")[];
  dueAt?: { start: string; end: string };
  createdAt?: { start: string; end: string };
};

type CalendarPage = {
  posts: {
    edges: { node: BufferCalendarPost }[];
    pageInfo: { hasNextPage: boolean; endCursor: string | null };
  };
};

async function fetchCalendarPosts(organizationId: string, filter: DatedPostFilter) {
  const result: BufferCalendarPost[] = [];
  const input = { organizationId, filter };
  let after: string | null = null;
  do {
    const { posts }: CalendarPage = await bufferQuery<CalendarPage>(
      `query CalendarPosts($input: PostsInput!, $after: String) {
        posts(first: 100, after: $after, input: $input) {
          edges { node {
            id channelId text status dueAt sentAt schedulingType notificationStatus externalLink
            metadata { ... on YoutubePostMetadata { title } }
          } }
          pageInfo { hasNextPage endCursor }
        }
      }`,
      { input, after },
    );
    result.push(...posts.edges.map(({ node }) => node));
    if (!posts.pageInfo.hasNextPage) return result;
    if (!posts.pageInfo.endCursor || posts.pageInfo.endCursor === after) {
      throw new Error("Buffer did not advance the calendar cursor.");
    }
    after = posts.pageInfo.endCursor;
  } while (after);
  return result;
}

export async function listCalendarPosts(start: number, end: number): Promise<CalendarPost[]> {
  const organizations = await listBufferChannels();
  const week = { start: new Date(start).toISOString(), end: new Date(end).toISOString() };
  // Buffer filters on due time and creation time. Include the adjacent weeks
  // so posts published across a scheduled week boundary can use their actual sent time.
  const adjacentWeek = 7 * 24 * 60 * 60 * 1000;
  const dueWindow = {
    start: new Date(start - adjacentWeek).toISOString(),
    end: new Date(end + adjacentWeek).toISOString(),
  };

  const results = await Promise.all(organizations.map(async ({ organization, channels }) => {
    if (!channels.length) return [];
    const channelIds = channels.map(({ id }) => id);
    const channelById = new Map(channels.map((channel) => [channel.id, channel]));
    const [duePosts, createdPosts] = await Promise.all([
      fetchCalendarPosts(organization.id, { channelIds, status: ["scheduled", "sent"], dueAt: dueWindow }),
      fetchCalendarPosts(organization.id, { channelIds, status: ["sent"], createdAt: week }),
    ]);
    const posts = new Map([...duePosts, ...createdPosts].map((post) => [post.id, post]));

    return [...posts.values()].flatMap((post): CalendarPost[] => {
      const channel = channelById.get(post.channelId);
      if (!channel || (post.status !== "scheduled" && post.status !== "sent")) return [];
      if (post.schedulingType === "notification" && post.notificationStatus !== "markedAsPublished") return [];

      const time = post.status === "sent" ? (post.sentAt ?? post.dueAt) : post.dueAt;
      if (!time) return [];
      const timestamp = Date.parse(time);
      if (!Number.isFinite(timestamp) || timestamp < start || timestamp >= end) return [];

      return [{
        id: post.id,
        channel: channel.name,
        service: channel.service,
        text: (post.metadata?.title || post.text).trim(),
        status: post.status === "sent" ? "published" : "scheduled",
        time,
        url: post.status === "sent" && post.externalLink?.startsWith("https://") ? post.externalLink : null,
      }];
    });
  }));

  return results.flat().sort((left, right) => Date.parse(left.time) - Date.parse(right.time));
}
