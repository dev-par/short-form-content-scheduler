import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createYouTube, formatEastern, type YouTubeVideo } from '../src/lib/youtube.ts';

const usage = `Upload Shorts to the Mikeypar YouTube channel.

  auth                 sign in (once)
  channel              show the signed-in channel
  status <video-id>    show a video's privacy and publish time
  reschedule <video-id> --at <time>   move a video that hasn't gone public yet
  upload --file <video.mp4> --title <title> --caption-file <caption.txt>
         --at <time>   schedule it to go public, like 2026-12-21T14:37:00-05:00
         --privacy <private|unlisted|public>   instead of --at (default: private)
         --dry-run     check everything without uploading
         --force       allow a second copy of a video already uploaded

If an upload is interrupted, run the same command again to continue it.`;

const clientId = process.env.YOUTUBE_CLIENT_ID?.trim() ?? '';
const clientSecret = process.env.YOUTUBE_CLIENT_SECRET?.trim() ?? '';

function describe(video: YouTubeVideo) {
  const { privacyStatus, publishAt, uploadStatus, failureReason, rejectionReason } = video.status ?? {};
  return [
    `Title:    ${video.snippet?.title}`,
    `Link:     https://www.youtube.com/shorts/${video.id}`,
    `Privacy:  ${privacyStatus}`,
    `Goes out: ${publishAt ? formatEastern(publishAt) : 'not scheduled'}`,
    `Upload:   ${[uploadStatus, failureReason, rejectionReason].filter(Boolean).join(', ')}`,
  ].join('\n');
}

async function run() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      file: { type: 'string' },
      title: { type: 'string' },
      'caption-file': { type: 'string' },
      at: { type: 'string' },
      privacy: { type: 'string' },
      'dry-run': { type: 'boolean' },
      force: { type: 'boolean' },
      help: { type: 'boolean' },
    },
  });
  const [action, id] = positionals;
  if (!action || values.help) return usage;

  const youtube = createYouTube({
    dir: fileURLToPath(new URL('../.youtube', import.meta.url)),
    clientId,
    clientSecret,
    log: (message) => console.error(message),
  });
  if (!values['dry-run'] && (!clientId || !clientSecret)) {
    throw new Error('YOUTUBE_CLIENT_ID and YOUTUBE_CLIENT_SECRET are missing from .env.local.');
  }

  switch (action) {
    case 'auth': {
      const channel = await youtube.signIn((url) => {
        console.error('Opening Google sign-in in your browser. Approve it within 10 minutes.');
        spawn('open', [url], { stdio: 'ignore', detached: true })
          .on('error', () => console.error("Couldn't open the browser."))
          .unref();
      });
      return `Signed in to ${channel.title} (${channel.id}).`;
    }
    case 'channel': {
      const channel = await youtube.checkChannel();
      return `Signed in to ${channel.title} (${channel.id}).`;
    }
    case 'status': {
      const video = await youtube.getVideo(id ?? '');
      if (!video) throw new Error('YouTube has no video with that ID.');
      return describe(video);
    }
    case 'reschedule': {
      if (!id || !values.at) throw new Error('reschedule needs a video ID and --at.');
      if (values['dry-run']) throw new Error('reschedule has no dry run. Use status to see the current time.');
      const { video, from } = await youtube.reschedule(id, values.at);
      return [`Moved from ${formatEastern(from)}`, describe(video)].join('\n');
    }
    case 'upload': {
      const { file, title, 'caption-file': captionFile, at, privacy, force } = values;
      if (!file || !title || !captionFile) throw new Error('upload needs --file, --title and --caption-file.');
      const request = { file, title, caption: await readFile(captionFile, 'utf8'), at, privacy, force };
      if (values['dry-run']) {
        const { metadata, facts, size, resume } = await youtube.prepare(request);
        const { publishAt, privacyStatus } = metadata.status;
        return [
          `Checks passed: ${facts.width}x${facts.height}, ${facts.seconds.toFixed(1)} seconds, ${(size / 1e6).toFixed(1)} MB`,
          `Goes out: ${publishAt ? formatEastern(publishAt) : `not scheduled (${privacyStatus})`}`,
          ...(resume ? ['This would continue an unfinished upload.'] : []),
          JSON.stringify(metadata, null, 2),
          'Dry run only. Nothing was uploaded.',
        ].join('\n');
      }
      const result = await youtube.upload(request);
      if (result.warnings.length) process.exitCode = 2; // uploaded, but needs a look: do not retry
      return [
        `Uploaded ${result.id}`,
        ...(result.video ? [describe(result.video)] : [`Link:     https://www.youtube.com/shorts/${result.id}`]),
        ...result.warnings.map((warning) => `CHECK THIS: ${warning}`),
      ].join('\n');
    }
    default:
      throw new Error(usage);
  }
}

try {
  console.log(await run());
} catch (error) {
  let message = error instanceof Error ? error.message : String(error);
  for (const secret of [clientId, clientSecret]) if (secret) message = message.replaceAll(secret, '[redacted]');
  console.error(message);
  process.exitCode = 1;
}
