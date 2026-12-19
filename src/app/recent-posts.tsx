import Image from "next/image";
import Link from "next/link";
import { canDeleteBufferDraft, canScheduleBufferDraft, getBufferThumbnails, listBufferVideoPosts } from "@/lib/buffer";
import { draftPlatforms, isDraftPlatform, type DraftOrganization } from "@/lib/drafts";
import { DeleteDraft } from "./delete-draft";
import { ScheduleDraft } from "./schedule-draft";

const utcFormat = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "UTC",
});

export async function RecentPosts({
  organizations,
  draftsOnly = false,
}: { organizations: DraftOrganization[]; draftsOnly?: boolean }) {
  const groups = await Promise.all(organizations.map(async ({ id, channels }) => {
    const posts = await listBufferVideoPosts(
      id,
      channels.map((channel) => channel.id),
      draftsOnly ? ["draft"] : undefined,
    ).catch(() => null);
    if (!posts) return null;

    const previews = posts.map((post) => ({
      post,
      assetId: post.assets.find((asset) => asset.id && asset.type === "video" && asset.status === "ready")?.id,
    }));
    const ids = [...new Set(previews.flatMap(({ assetId }) => assetId ? [assetId] : []))];
    const thumbnails = await getBufferThumbnails(id, ids).catch(() => null);
    return previews.map(({ post, assetId }) => ({
      ...post,
      thumbnail: assetId ? thumbnails?.get(assetId) : undefined,
    }));
  }));
  const posts = groups.flatMap((group) => group ?? [])
    .sort((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt));

  return (
    <section className="recent-posts" aria-labelledby="recent-posts-title">
      <div className="recent-posts-header">
        <h2 id="recent-posts-title">{draftsOnly ? "Unscheduled drafts" : "Recent drafts and scheduled posts"}</h2>
        {draftsOnly && posts.length > 0 && <Link className="manage-link" href="/#recent-posts-title">Schedule in Composer</Link>}
      </div>
      {groups.some((group) => group === null) && (
        <p className="notice" role="status">Couldn’t load some posts. Refresh the page to try again.</p>
      )}
      {posts.length === 0 && groups.every((group) => group !== null) && (
        <p className="notice">Saved drafts will appear here.</p>
      )}
      {posts.length > 0 && (
        <ul className="channel-list">
          {posts.map((post) => {
            const { id, text, channel, createdAt, status, dueAt, schedulingType, metadata, thumbnail } = post;
            const scheduledReminder = status === "scheduled" && schedulingType === "notification";
            const platform = isDraftPlatform(channel.service) ? draftPlatforms[channel.service] : channel.service;
            const canSchedule = !draftsOnly && canScheduleBufferDraft(post);
            const canDelete = !draftsOnly && canDeleteBufferDraft(post);

            return (
              <li className="recent-post" key={id}>
                <div className="recent-post-body">
                  {thumbnail && <Image className="saved-thumbnail" src={thumbnail} alt="Video thumbnail"
                    width={72} height={128} unoptimized referrerPolicy="no-referrer" />}
                  <div className="recent-post-content">
                    <div className="recent-post-heading">
                      <strong>{platform} · @{channel.name.replace(/^@/, "")}</strong>
                      <span>{scheduledReminder ? "Reminder" : status === "scheduled" ? "Scheduled" : "Draft"}</span>
                    </div>
                    {metadata?.title && <p className="post-caption"><strong>{metadata.title}</strong></p>}
                    {metadata?.privacy && <p className="field-hint">YouTube visibility: {metadata.privacy}</p>}
                    {text.trim() && <p className="post-caption">{text}</p>}
                    {status === "scheduled" && dueAt ? (
                      <p className="field-hint">{scheduledReminder ? "Reminds" : "Publishes"} <time dateTime={dueAt}>{utcFormat.format(new Date(dueAt))} UTC</time></p>
                    ) : (
                      <p className="field-hint">Saved <time dateTime={createdAt}>{utcFormat.format(new Date(createdAt))} UTC</time></p>
                    )}
                    {(canSchedule || canDelete) && <div className="recent-post-actions">
                      {canSchedule && <ScheduleDraft postId={id} />}
                      {canDelete && <DeleteDraft postId={id} />}
                    </div>}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
