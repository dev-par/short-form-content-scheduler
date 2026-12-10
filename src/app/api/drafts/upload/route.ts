import { listBufferChannels, uploadBufferVideo } from "@/lib/buffer";
import { isBufferId, isDraftPlatform, MAX_VIDEO_BYTES } from "@/lib/drafts";
import { isLocalBrowserRequest } from "@/lib/local-request";

export async function POST(request: Request) {
  if (!isLocalBrowserRequest(request)) {
    return Response.json({ error: "Open the scheduler on localhost to upload videos." }, { status: 403 });
  }

  const organizationId = request.headers.get("x-organization-id");
  const size = Number(request.headers.get("content-length"));
  const filename = decodeFilename(request.headers.get("x-video-name"));
  if (!isBufferId(organizationId) || !filename || request.headers.get("content-type") !== "video/mp4") {
    return Response.json({ error: "Choose an MP4 for a connected Buffer organization." }, { status: 400 });
  }
  if (!request.body || !Number.isSafeInteger(size) || size < 1 || size > MAX_VIDEO_BYTES) {
    return Response.json({ error: "Choose a nonempty MP4 of 100 MB or less." }, { status: 413 });
  }

  try {
    const groups = await listBufferChannels();
    const group = groups.find(({ organization }) => organization.id === organizationId);
    if (!group?.channels.some(({ service }) => isDraftPlatform(service))) {
      return Response.json({ error: "This organization has no available draft destinations." }, { status: 400 });
    }
    const asset = await uploadBufferVideo(request.body, { filename, size, organizationId });
    return Response.json(asset, { status: 201 });
  } catch {
    return Response.json({ error: "Couldn’t upload the video to Buffer. Check your connection and try again." }, { status: 502 });
  }
}

function decodeFilename(header: string | null) {
  if (!header) return null;
  try {
    const filename = decodeURIComponent(header);
    return filename.length <= 255 && !/[/\\\u0000-\u001f\u007f]/.test(filename) && /\.mp4$/i.test(filename)
      ? filename
      : null;
  } catch {
    return null;
  }
}
