import { listCalendarPosts } from "@/lib/buffer-calendar";
import { isLocalRequest } from "@/lib/local-request";

const dayInMilliseconds = 24 * 60 * 60 * 1000;

export async function GET(request: Request) {
  if (!isLocalRequest(request)) {
    return Response.json({ error: "Open the scheduler on localhost to view your calendar." }, { status: 403 });
  }

  const query = new URL(request.url).searchParams;
  const start = Date.parse(query.get("start") ?? "");
  const end = Date.parse(query.get("end") ?? "");
  const duration = end - start;
  if (!Number.isFinite(duration) || duration < 6 * dayInMilliseconds || duration > 8 * dayInMilliseconds) {
    return Response.json({ error: "Choose a valid calendar week." }, { status: 400 });
  }

  try {
    return Response.json({ posts: await listCalendarPosts(start, end) }, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch {
    return Response.json({ error: "Couldn’t load your calendar from Buffer." }, { status: 502 });
  }
}
