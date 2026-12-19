import { canScheduleBufferDraft, getBufferVideoPost, scheduleBufferDraft, type BufferPost } from "@/lib/buffer";
import { isBufferId, isDraftPlatform } from "@/lib/drafts";
import { isLocalBrowserRequest } from "@/lib/local-request";

import { activeDraftMutations } from "../../post-mutations";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ postId: string }> },
) {
  if (!isLocalBrowserRequest(request)) {
    return Response.json({ error: "Open the scheduler on localhost to schedule drafts." }, { status: 403 });
  }

  const { postId: parameter } = await params;
  const postId = parameter.toLowerCase();
  const body: { dueAt?: unknown } | null = await request.json().catch(() => null);
  const dueAt = body?.dueAt;
  if (!isBufferId(postId) || typeof dueAt !== "string"
    || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{3})?)?(Z|[+-]\d{2}:\d{2})$/.test(dueAt)) {
    return Response.json({ error: "Choose a draft and a publish time." }, { status: 400 });
  }

  const requestedTime = Date.parse(dueAt);
  if (!Number.isFinite(requestedTime) || requestedTime <= Date.now()) {
    return Response.json({ error: "Choose a publish time in the future." }, { status: 400 });
  }
  if (activeDraftMutations.has(postId)) {
    return Response.json({ error: "This draft is already being updated. Check its status in Buffer." }, { status: 409 });
  }

  activeDraftMutations.add(postId);
  try {
    const post = await getBufferVideoPost(postId);
    if (isDraftPlatform(post.channel.service) && post.schedulingType === "automatic"
      && scheduleMatches(post, requestedTime)) {
      return scheduleResponse(post);
    }
    if (!canScheduleBufferDraft(post)) {
      return Response.json({ error: "This post is no longer available to schedule as a draft." }, { status: 409 });
    }
    if (requestedTime <= Date.now()) {
      return Response.json({ error: "Choose a publish time in the future." }, { status: 400 });
    }

    const updated = await scheduleBufferDraft(postId, new Date(requestedTime).toISOString()).catch(() => undefined);
    if (updated?.id === postId && scheduleMatches(updated, requestedTime)) {
      return scheduleResponse(updated);
    }

    const current = await getBufferVideoPost(postId);
    if (current.schedulingType === "automatic" && scheduleMatches(current, requestedTime)) {
      return scheduleResponse(current);
    }
    return schedulingUnconfirmed();
  } catch {
    return schedulingUnconfirmed();
  } finally {
    activeDraftMutations.delete(postId);
  }
}

function scheduleMatches(post: BufferPost, time: number) {
  return post.status === "scheduled" && post.dueAt !== null && Date.parse(post.dueAt) === time;
}

function scheduleResponse(post: BufferPost) {
  return Response.json({ postId: post.id, dueAt: post.dueAt, status: post.status });
}

function schedulingUnconfirmed() {
  return Response.json({ error: "Couldn’t confirm the publish time. Check the post in Buffer before trying again." }, { status: 502 });
}
