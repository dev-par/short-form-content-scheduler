import assert from "node:assert/strict";
import { mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createYouTube, parsePublishTime, YOUTUBE_CHANNEL_ID, YOUTUBE_SCOPES, type UploadRecord } from "../src/lib/youtube.ts";

const NOW = Date.parse("2026-12-19T16:00:00Z");
const AT = "2026-12-21T14:37:00-05:00";
const CAPTION = "In this town… three knocks.\n\n🎬 Waitlist in bio\n\n#viral";
const SIZE = 20 * 1024 * 1024;
const SESSION = "https://www.googleapis.com/upload/session-secret";

type Fault = "before" | "after" | 503 | 404;

/** A pretend YouTube. `faults` are used up one per chunk sent. */
async function setup({ channel = YOUTUBE_CHANNEL_ID, faults = [] as Fault[], seconds = 100, width = 1080, height = 1920, signedIn = true } = {}) {
  const dir = await mkdtemp(join(tmpdir(), "youtube-test-"));
  const file = join(dir, "video.mp4");
  await writeFile(file, Buffer.alloc(SIZE, 7));
  if (signedIn) await writeFile(join(dir, "token.json"), JSON.stringify({ refreshToken: "refresh-secret" }));
  const server = { sessions: 0, videos: 0, received: 0, bytes: 0, metadata: null as null | { snippet: object; status: object }, tokenBody: null as null | URLSearchParams, scope: YOUTUBE_SCOPES.join(" "), expired: false, override: {} as object, pending: null as null | object, updates: [] as { id: string; status: Record<string, unknown> }[], staleReads: 0 };
  const json = (body: unknown, status = 200) => Response.json(body, { status });

  const fake = (async (input: string, init: RequestInit = {}) => {
    const url = String(input);
    if (url.startsWith("https://oauth2.googleapis.com/")) {
      server.tokenBody = init.body as URLSearchParams;
      return json({ access_token: "access-secret", expires_in: 3600, refresh_token: "refresh-secret", scope: server.scope });
    }
    if (url.includes("/channels?")) return json({ items: [{ id: channel, snippet: { title: "Some channel" } }] });
    if (url.endsWith("/videos?part=status") && init.method === "PUT") {
      const update = JSON.parse(String(init.body));
      server.updates.push(update);
      server.pending = update.status;
      return json(update);
    }
    if (url.includes("/videos?part=")) {
      if (server.pending && server.staleReads-- <= 0) {
        server.override = server.pending;
        server.pending = null;
      }
      return json({ items: [{ id: "abcdefghijk", snippet: { channelId: channel, ...server.metadata?.snippet }, status: { ...server.metadata?.status, ...server.override } }] });
    }
    if (url.includes("uploadType=resumable")) {
      server.sessions++;
      server.received = 0;
      server.metadata = JSON.parse(String(init.body));
      return new Response(null, { status: 200, headers: { location: SESSION } });
    }
    assert.equal(url, SESSION);
    if (server.expired) return new Response(null, { status: 404 });
    const range = new Headers(init.headers).get("content-range")!;
    const chunk = /^bytes (\d+)-(\d+)\//.exec(range);
    if (chunk) {
      const fault = faults.shift();
      if (fault === "before") throw new TypeError("fetch failed");
      if (typeof fault === "number") return new Response(null, { status: fault });
      assert.equal(Number(chunk[1]), server.received, "chunks must continue where YouTube left off");
      server.received = Number(chunk[2]) + 1;
      server.bytes += (init.body as Uint8Array).byteLength;
      if (server.received === SIZE) server.videos++;
      if (fault === "after") throw new TypeError("fetch failed");
    }
    if (server.received === SIZE) return json({ id: "abcdefghijk" });
    return new Response(null, { status: 308, headers: server.received ? { range: `bytes=0-${server.received - 1}` } : {} });
  }) as typeof fetch;

  const youtube = createYouTube({
    dir, clientId: "client-id", clientSecret: "client-secret", fetch: fake,
    probe: async () => ({ width, height, seconds }), now: () => NOW, wait: async () => {},
  });
  const request = { file, title: "Three Knocks", caption: CAPTION, at: AT };
  const records = async () => JSON.parse(await readFile(join(dir, "uploads.json"), "utf8")) as UploadRecord[];
  return { dir, youtube, request, server, records, faults };
}

test("schedules a Short: private, with the right time, caption and audience", async () => {
  const { youtube, request, server, records } = await setup();
  const result = await youtube.upload(request);
  assert.deepEqual(result.warnings, []);
  assert.equal(server.bytes, SIZE);
  assert.deepEqual(server.metadata, {
    snippet: { title: "Three Knocks", description: CAPTION, categoryId: "22" },
    status: { privacyStatus: "private", selfDeclaredMadeForKids: false, publishAt: "2026-12-21T19:37:00.000Z" },
  });
  const [record] = await records();
  assert.equal(record.status, "done");
  assert.equal(record.sessionUrl, undefined);
});

test("stays private when no time or privacy is given", async () => {
  const { youtube, request, server } = await setup();
  await youtube.upload({ ...request, at: undefined });
  assert.deepEqual(server.metadata?.status, { privacyStatus: "private", selfDeclaredMadeForKids: false });
});

test("refuses the wrong channel before uploading", async () => {
  const { youtube, request, server } = await setup({ channel: "UCsomeoneelse" });
  await assert.rejects(youtube.upload(request), /Wrong channel/);
  assert.equal(server.sessions, 0);
});

test("refuses bad times", () => {
  for (const [value, reason] of [
    ["2026-12-21T14:37:00", /time zone/],
    ["tomorrow", /time zone/],
    ["2026-12-18T14:37:00-05:00", /15 minutes/],
    ["2026-12-19T11:10:00-05:00", /15 minutes/],
    ["2027-02-30T12:00:00-05:00", /doesn't exist/],
    ["2026-12-21T25:00:00-05:00", /doesn't exist/],
  ] as const) assert.throws(() => parsePublishTime(value, NOW), reason, value);
});

test("refuses videos that wouldn't be Shorts", async () => {
  const long = await setup({ seconds: 183.6 });
  await assert.rejects(long.youtube.upload(long.request), /180 seconds/);
  const wide = await setup({ width: 1920, height: 1080 });
  await assert.rejects(wide.youtube.upload(wide.request), /vertical/);
  assert.equal(long.server.sessions + wide.server.sessions, 0);
});

test("refuses bad details and mixed settings", async () => {
  const { youtube, request, server } = await setup();
  await assert.rejects(youtube.upload({ ...request, privacy: "public" }), /either --at or --privacy/);
  await assert.rejects(youtube.upload({ ...request, at: undefined, privacy: "pubic" }), /Privacy must be/);
  await assert.rejects(youtube.upload({ ...request, title: " " }), /title/);
  await assert.rejects(youtube.upload({ ...request, title: "x".repeat(101) }), /title/);
  await assert.rejects(youtube.upload({ ...request, caption: "" }), /caption/);
  assert.equal(server.sessions, 0);
});

test("refuses a repeat upload unless forced", async () => {
  const { youtube, request, server } = await setup();
  await youtube.upload(request);
  await assert.rejects(youtube.upload({ ...request, title: "New title" }), /already uploaded as abcdefghijk/);
  assert.equal(server.videos, 1);
  await youtube.upload({ ...request, force: true });
  assert.equal(server.videos, 2);
});

test("recovers from dropped connections and server errors without a second video", async () => {
  for (const faults of [["before"], ["after"], [503], [undefined, undefined, "after"], ["before", 503, "after"]] as Fault[][]) {
    const { youtube, request, server } = await setup({ faults });
    await youtube.upload(request);
    assert.deepEqual([server.sessions, server.videos, server.bytes], [1, 1, SIZE], JSON.stringify(faults));
  }
});

test("continues an interrupted upload on the next run", async () => {
  const { youtube, request, server, records, faults } = await setup({ faults: [undefined as never, ...Array<Fault>(20).fill("before")] });
  await assert.rejects(youtube.upload(request), /Run the same command again/);
  assert.equal((await records())[0].status, "uploading");
  faults.length = 0;
  await assert.rejects(youtube.upload({ ...request, title: "Changed" }), /different title/);
  await youtube.upload(request);
  assert.deepEqual([server.sessions, server.videos, server.bytes], [1, 1, SIZE]);
  assert.equal((await records()).length, 1);
});

test("finds a finished upload whose confirmation was lost", async () => {
  const { youtube, request, server, records } = await setup();
  await youtube.upload(request);
  const [record] = await records();
  const dir = join(request.file, "..");
  await writeFile(join(dir, "uploads.json"), JSON.stringify([{ ...record, status: "uploading", videoId: undefined, sessionUrl: SESSION }]));
  const result = await youtube.upload(request);
  assert.equal(result.id, "abcdefghijk");
  assert.deepEqual([server.sessions, server.videos], [1, 1]);
});

test("doesn't restart by itself when an unfinished upload has expired", async () => {
  const { youtube, request, server, faults } = await setup({ faults: Array<Fault>(20).fill("before") });
  await assert.rejects(youtube.upload(request));
  faults.length = 0;
  server.expired = true;
  await assert.rejects(youtube.upload(request), /Check YouTube Studio/);
  assert.equal(server.sessions, 1);
});

test("refuses two uploads at once and a damaged log", async () => {
  const { dir, youtube, request, server } = await setup();
  const results = await Promise.allSettled([youtube.upload(request), youtube.upload(request)]);
  assert.deepEqual(results.map(({ status }) => status).sort(), ["fulfilled", "rejected"]);
  await writeFile(join(dir, "uploads.json"), "{oops");
  await assert.rejects(youtube.upload(request), /damaged/);
  assert.equal(server.videos, 1);
});

test("warns when YouTube saved something different", async () => {
  const { youtube, request, server } = await setup();
  server.override = { publishAt: undefined };
  const { warnings } = await youtube.upload(request);
  assert.match(warnings.join(), /Publish time is not set/);
});

test("signs in, ignores forged replies, and saves only the right channel", async () => {
  const good = await setup({ signedIn: false });
  const visit = async (url: string) => {
    const params = new URL(url).searchParams;
    const redirect = params.get("redirect_uri")!;
    assert.equal((await fetch(`${redirect}/?code=evil&state=wrong`)).status, 404);
    assert.equal((await fetch(`${redirect}/?code=good-code&state=${params.get("state")}`)).status, 200);
  };
  await good.youtube.signIn((url) => void visit(url));
  assert.equal(good.server.tokenBody?.get("code"), "good-code");
  assert.equal((await stat(join(good.dir, "token.json"))).mode & 0o777, 0o600);

  const wrong = await setup({ signedIn: false, channel: "UCsomeoneelse" });
  await assert.rejects(wrong.youtube.signIn((url) => void visit(url)), /Wrong channel/);
  await assert.rejects(stat(join(wrong.dir, "token.json")));

  const partial = await setup({ signedIn: false });
  partial.server.scope = YOUTUBE_SCOPES[0];
  await assert.rejects(partial.youtube.signIn((url) => void visit(url)), /Every YouTube permission/);
});

test("moves a scheduled video and keeps its other settings", async () => {
  const { youtube, server } = await setup();
  const settings = { privacyStatus: "private", license: "youtube", embeddable: false, publicStatsViewable: true, selfDeclaredMadeForKids: false };
  server.override = { ...settings, uploadStatus: "processed", publishAt: "2026-12-21T19:37:00Z" };
  const { video, from } = await youtube.reschedule("abcdefghijk", "2026-12-23T20:17:00-05:00");
  assert.equal(from, "2026-12-21T19:37:00Z");
  assert.equal(video.status?.publishAt, "2026-12-24T01:17:00.000Z");
  assert.deepEqual(server.updates, [{ id: "abcdefghijk", status: { ...settings, publishAt: "2026-12-24T01:17:00.000Z" } }]);
});

test("refuses to move videos that are public, unscheduled, due now, or on another channel", async () => {
  const move = "2026-12-23T20:17:00-05:00";
  for (const [status, reason] of [
    [{ privacyStatus: "public" }, /Only a scheduled video/],
    [{ privacyStatus: "private" }, /Only a scheduled video/],
    [{ privacyStatus: "private", publishAt: "2026-12-19T15:59:00Z" }, /going public now/],
  ] as const) {
    const { youtube, server } = await setup();
    server.override = status;
    await assert.rejects(youtube.reschedule("abcdefghijk", move), reason);
    assert.equal(server.updates.length, 0);
  }
  const { youtube, server } = await setup({ channel: "UCsomeoneelse" });
  await assert.rejects(youtube.reschedule("abcdefghijk", move), /Wrong channel/);
  await assert.rejects(youtube.reschedule("abcdefghijk", "2026-12-19T11:10:00-05:00"), /15 minutes/);
  assert.equal(server.updates.length, 0);
});

test("waits for YouTube to show the new time, and reports when it never does", async () => {
  const { youtube, server } = await setup();
  server.override = { privacyStatus: "private", publishAt: "2026-12-21T19:37:00Z" };
  server.staleReads = 2;
  await youtube.reschedule("abcdefghijk", "2026-12-23T20:17:00-05:00");
  server.staleReads = 100;
  await assert.rejects(youtube.reschedule("abcdefghijk", "2026-12-24T20:17:00-05:00"), /still shows 2026-12-24T01:17:00.000Z/);
});
