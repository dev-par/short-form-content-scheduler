import { openAsBlob } from 'node:fs';
import { basename } from 'node:path';
import {
  bufferPostFields,
  bufferQuery,
  createBufferDraft,
  createBufferPost,
  listBufferChannels,
  uploadBufferVideo,
  type BufferPost,
} from '../src/lib/buffer.ts';
import { isBufferId, MAX_VIDEO_BYTES } from '../src/lib/drafts.ts';

const [action, ...args] = process.argv.slice(2);
const usage = [
  'channels',
  'upload <organization-id> <file.mp4>',
  'schedule <channel-id> <asset-id> <ISO-timestamp-with-offset> <title>',
  'draft <instagram|tiktok> <channel-id> <asset-id> [caption]',
  'status <post-id>',
].join('\n');

const key = process.env.BUFFER_API_KEY;

function requireId(id: string | undefined) {
  if (!isBufferId(id)) throw new Error('Expected a 24-character Buffer ID.');
  return id;
}

async function run() {
  if (!action || action === '--help') return usage;
  if (!key) throw new Error('BUFFER_API_KEY is missing.');
  switch (action) {
    case 'channels':
      return await listBufferChannels();
    case 'upload': {
      const organizationId = requireId(args[0]);
      const path = args[1] ?? '';
      if (!/\.mp4$/i.test(path)) throw new Error('Choose an MP4 for the smoke test.');
      const file = await openAsBlob(path);
      if (!file.size || file.size > MAX_VIDEO_BYTES) throw new Error('Choose a nonempty MP4 of 300 MB or less.');
      return await uploadBufferVideo(file, { filename: basename(path), size: file.size, organizationId });
    }
    case 'schedule': {
      const channelId = requireId(args[0]);
      const assetId = requireId(args[1]);
      const [timestamp, title] = args.slice(2);
      if (!timestamp || !/(Z|[+-]\d\d:\d\d)$/.test(timestamp) || !(Date.parse(timestamp) > Date.now())) {
        throw new Error('Choose a future ISO timestamp with a UTC offset.');
      }
      if (!title?.trim()) throw new Error('Enter a title for the test Short.');
      const input = {
        channelId,
        assets: [{ video: { id: assetId } }],
        schedulingType: 'automatic',
        mode: 'customScheduled',
        dueAt: new Date(timestamp).toISOString(),
        text: '',
        metadata: {
          youtube: { categoryId: '22', title, type: 'short', privacy: 'unlisted', notifySubscribers: false },
        },
      };
      return await createBufferPost(input);
    }
    case 'draft': {
      const [service, channel, asset, caption = ''] = args;
      if (service !== "instagram" && service !== "tiktok") {
        throw new Error('Choose instagram or tiktok for this draft test.');
      }

      const channelId = requireId(channel);
      const assetId = requireId(asset);
      return await createBufferDraft(service, channelId, assetId, caption);
    }
    case 'status': {
      const input = { id: requireId(args[0]) };
      const { post } = await bufferQuery<{ post: BufferPost }>(`query Status($input: PostInput!) { post(input: $input) { ${bufferPostFields} } }`, { input });
      return post;
    }
    default:
      throw new Error(usage);
  }
}

try {
  const result = await run();
  console.log(typeof result === 'string' ? result : JSON.stringify(result, null, 2));
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(key ? message.replaceAll(key, '[redacted]') : message);
  process.exitCode = 1;
}
