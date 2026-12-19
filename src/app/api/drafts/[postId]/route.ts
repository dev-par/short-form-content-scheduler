import { canDeleteBufferDraft, deleteBufferDraft, getBufferVideoPost } from "@/lib/buffer";
import { isBufferId } from "@/lib/drafts";
import { isLocalBrowserRequest } from "@/lib/local-request";
import { activeDraftMutations } from "../post-mutations";

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ postId: string }> },
) {
  if (!isLocalBrowserRequest(request)) {
    return Response.json({ error: "Open the scheduler on localhost to delete drafts." }, { status: 403 });
  }

  const { postId: parameter } = await params;
  const postId = parameter.toLowerCase();
  if (!isBufferId(postId)) {
    return Response.json({ error: "Choose a valid draft." }, { status: 400 });
  }
  if (activeDraftMutations.has(postId)) {
    return Response.json({ error: "This draft is already being updated." }, { status: 409 });
  }

  activeDraftMutations.add(postId);
  try {
    const post = await getBufferVideoPost(postId);
    if (!canDeleteBufferDraft(post)) {
      return Response.json({ error: "Only drafts can be deleted here." }, { status: 409 });
    }
    if (await deleteBufferDraft(postId)) return Response.json({ postId });
  } catch {
    // A request can fail after Buffer deletes the draft. Refresh the list before retrying.
  } finally {
    activeDraftMutations.delete(postId);
  }
  return Response.json({ error: "Couldn’t confirm deletion. Check the draft in Buffer." }, { status: 502 });
}
