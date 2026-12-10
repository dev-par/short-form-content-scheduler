import { canScheduleBufferDraft, listBufferVideoPosts } from "@/lib/buffer";
import { draftPlatforms, isDraftPlatform, type DraftOrganization } from "@/lib/drafts";
import { ScheduleDraft } from "./schedule-draft";

const utcFormat = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "UTC",
});

export async function RecentPosts({ organizations }: { organizations: DraftOrganization[] }) {
  const groups = await Promise.all(organizations.map(async ({ id, channels }) =>
    listBufferVideoPosts(id, channels.map((channel) => channel.id)).catch(() => null),
  ));
  const posts = groups.flatMap((group) => group ?? [])
    .sort((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt));

  return (
    <section className="recent-posts" aria-labelledby="recent-posts-title">
      <h2 id="recent-posts-title">Recent drafts and scheduled posts</h2>
      {groups.some((group) => group === null) && (
        <p className="notice" role="status">Couldn’t load some posts. Refresh the page to try again.</p>
      )}
      {posts.length === 0 && groups.every((group) => group !== null) && (
        <p className="notice">Saved drafts will appear here.</p>
      )}
      {posts.length > 0 && (
        <ul className="channel-list">
          {posts.map((post) => {
            const { id, text, channel, createdAt, status, dueAt, schedulingType } = post;
            const scheduledReminder = status === "scheduled" && schedulingType === "notification";
            const platform = isDraftPlatform(channel.service) ? draftPlatforms[channel.service] : channel.service;

            return (
              <li className="recent-post" key={id}>
                <div className="recent-post-heading">
                  <strong>{platform} · @{channel.name.replace(/^@/, "")}</strong>
                  <span>{scheduledReminder ? "Reminder" : status === "scheduled" ? "Scheduled" : "Draft"}</span>
                </div>
                {text.trim() && <p className="post-caption">{text}</p>}
                {status === "scheduled" && dueAt ? (
                  <p className="field-hint">{scheduledReminder ? "Reminds" : "Publishes"} <time dateTime={dueAt}>{utcFormat.format(new Date(dueAt))} UTC</time></p>
                ) : (
                  <p className="field-hint">Saved <time dateTime={createdAt}>{utcFormat.format(new Date(createdAt))} UTC</time></p>
                )}
                {canScheduleBufferDraft(post) && <ScheduleDraft postId={id} />}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
