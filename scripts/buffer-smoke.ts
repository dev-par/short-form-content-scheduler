import { openAsBlob } from 'node:fs';
import { basename } from 'node:path';
import { bufferQuery, bufferRequest, listBufferChannels } from '../src/lib/buffer.ts';

type BufferPost = {
  id: string;
  status: string;
  dueAt: string | null;
  sentAt: string | null;
  externalLink: string | null;
  error: { message: string } | null;
};

type BufferAsset = { id: string; status: string };

const [action, ...args] = process.argv.slice(2);
const usage = [
  'channels',
  'upload <organization-id> <file.mp4>',
  'schedule <channel-id> <asset-id> <ISO-timestamp-with-offset> <title>',
  'draft <instagram|tiktok> <channel-id> <asset-id> [caption]',
  'status <post-id>',
].join('\n');

const key = process.env.BUFFER_API_KEY;
const postFields = 'id status dueAt sentAt externalLink error { message }';

function requireId(id: string | undefined) {
  if (!id || !/^[a-f0-9]{24}$/i.test(id)) throw new Error('Expected a 24-character Buffer ID.');
  return id;
}

async function createPost(input: Record<string, unknown>) {
  const result = await bufferQuery<{ createPost: { post?: BufferPost; message?: string } }>(`
    mutation CreatePost($input: CreatePostInput!) {
      createPost(input: $input) {
        ... on PostActionSuccess { post { ${postFields} } }
        ... on MutationError { message }
      }
    }`, { input });
  if (!result.createPost.post) throw new Error(result.createPost.message ?? 'Buffer did not return a post.');
  return result.createPost.post;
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
      const file = await openAsBlob(path, { type: 'application/offset+octet-stream' });
      if (!file.size || file.size > 100_000_000) throw new Error('Choose a nonempty MP4 under 100 MB for this one-request test.');
      const encode = (value: string) => Buffer.from(value).toString('base64');
      const upload = await bufferRequest<BufferAsset>('https://uploads.buffer.com/uploads', {
        method: 'POST',
        headers: {
          'Content-Type': file.type,
          'Tus-Resumable': '1.0.0',
          'Upload-Length': String(file.size),
          'Upload-Metadata': `filename ${encode(basename(path))},organizationId ${encode(organizationId)}`,
        },
        body: file,
        signal: AbortSignal.timeout(180_000),
      });
      if (upload.status !== 'ready') throw new Error(`Buffer asset ${upload.id} has status ${upload.status}.`);
      return { assetId: upload.id, status: upload.status };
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
      return await createPost(input);
    }
    case 'draft': {
      const [service, channel, asset, caption = ''] = args;
      if (service !== 'instagram' && service !== 'tiktok') {
        throw new Error('Choose instagram or tiktok for this draft test.');
      }

      const channelId = requireId(channel);
      const assetId = requireId(asset);
      return await createPost({
        channelId,
        assets: [{ video: { id: assetId } }],
        schedulingType: 'automatic',
        mode: 'addToQueue',
        saveToDraft: true,
        text: caption,
        metadata: service === 'instagram'
          ? { instagram: { type: 'reel', shouldShareToFeed: true } }
          : { tiktok: {} },
      });
    }
    case 'status': {
      const input = { id: requireId(args[0]) };
      const { post } = await bufferQuery<{ post: BufferPost }>(`query Status($input: PostInput!) { post(input: $input) { ${postFields} } }`, { input });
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
