import { connection } from "next/server";
import { Suspense } from "react";
import { listBufferChannels } from "@/lib/buffer";
import { isDraftPlatform, type DraftOrganization } from "@/lib/drafts";
import { DraftComposer } from "./draft-composer";
import { RecentPosts } from "./recent-posts";
import { StudioHeader } from "./studio-header";

const platforms: Record<string, { label: string; mark: string }> = {
  youtube: { label: "YouTube Shorts", mark: "YT" },
  instagram: { label: "Instagram Reels", mark: "IG" },
  tiktok: { label: "TikTok", mark: "TT" },
};

export default function Home() {
  return (
    <main className="studio">
      <StudioHeader view="composer" />
      <div className="page-heading">
        <h1>Publishing channels</h1>
      </div>
      <Suspense fallback={<p className="notice" role="status">Loading channels…</p>}>
        <PublishingChannels />
      </Suspense>
    </main>
  );
}

async function PublishingChannels() {
  await connection();
  const configured = Boolean(process.env.BUFFER_API_KEY?.trim());
  const groups = configured ? await listBufferChannels().catch(() => null) : null;
  const channelCount = groups?.reduce((total, group) => total + group.channels.length, 0) ?? 0;

  const draftOrganizations: DraftOrganization[] = (groups ?? []).flatMap(({ organization, channels }) => {
    const eligible = channels.flatMap(({ id, name, service }) =>
      isDraftPlatform(service) ? [{ id, name, service }] : [],
    );
    return eligible.length ? [{ ...organization, channels: eligible }] : [];
  });

  return (
    <>
      {draftOrganizations.length > 0 && (
        <>
          <DraftComposer organizations={draftOrganizations} />
          <Suspense fallback={<p className="notice" role="status">Loading drafts and scheduled posts…</p>}>
            <RecentPosts organizations={draftOrganizations} />
          </Suspense>
        </>
      )}
      {groups && channelCount > 0 && !draftOrganizations.length && (
        <p className="notice">Connect Instagram or TikTok in Buffer to create video drafts.</p>
      )}
      {channelCount > 0 && (
        <p className="channel-summary">{channelCount} {channelCount === 1 ? "account" : "accounts"}</p>
      )}
      {!configured && (
        <p className="notice">Add your Buffer key to <code>.env.local</code> and restart the app.</p>
      )}
      {configured && !groups && (
        <p className="notice" role="status">Couldn’t load channels. Check your Buffer key and refresh the page.</p>
      )}
      {groups && channelCount === 0 && (
        <p className="notice">Connect a channel in Buffer, then refresh this page.</p>
      )}
      {groups?.map(({ organization, channels }) => (
        channels.length > 0 && (
          <section className="channel-group" key={organization.id} aria-label={organization.name}>
            {groups.length > 1 && <h2>{organization.name}</h2>}
            <ul className="channel-list">
              {channels.map((channel) => {
                const platform = platforms[channel.service];
                return (
                  <li key={channel.id} className="channel">
                    <span className="platform-mark" aria-hidden="true">
                      {platform?.mark ?? channel.service.slice(0, 2).toUpperCase()}
                    </span>
                    <span className="channel-label">
                      <strong>{channel.name}</strong>
                      <span>{platform?.label ?? channel.service}</span>
                    </span>
                    <span className="channel-provider">Buffer</span>
                  </li>
                );
              })}
            </ul>
          </section>
        )
      ))}
    </>
  );
}
