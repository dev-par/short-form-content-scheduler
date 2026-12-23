import { execFile } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, open, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { basename, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";

// The Mikeypar channel. Uploads to any other channel are refused.
export const YOUTUBE_CHANNEL_ID = "UC8tGVSxaCrKQSWiNTNqVP1A";
export const YOUTUBE_SCOPES = [
  "https://www.googleapis.com/auth/youtube.upload",
  "https://www.googleapis.com/auth/youtube.readonly",
  "https://www.googleapis.com/auth/youtube.force-ssl", // changing the time of a scheduled video
];
export const MAX_SHORT_SECONDS = 180;
const MIN_LEAD_MS = 15 * 60_000;
const CHUNK_BYTES = 8 * 1024 * 1024; // must be a multiple of 256 KB
const MAX_FAILURES = 5;
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const API_URL = "https://www.googleapis.com/youtube/v3";
const UPLOAD_URL = "https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status";

export type Privacy = "private" | "unlisted" | "public";
export type VideoFacts = { width: number; height: number; seconds: number };
export type UploadRequest = {
  file: string;
  title: string;
  caption: string;
  at?: string;
  privacy?: string;
  force?: boolean;
};
export type UploadRecord = {
  hash: string;
  file: string;
  size: number;
  metadata: string;
  title: string;
  publishAt: string | null;
  privacy: Privacy;
  startedAt: string;
  status: "uploading" | "done";
  sessionUrl?: string;
  videoId?: string;
};
export type YouTubeVideo = {
  id: string;
  snippet?: { title?: string; description?: string; channelId?: string };
  status?: {
    privacyStatus?: string;
    publishAt?: string;
    uploadStatus?: string;
    failureReason?: string;
    rejectionReason?: string;
    license?: string;
    embeddable?: boolean;
    publicStatsViewable?: boolean;
    selfDeclaredMadeForKids?: boolean;
    containsSyntheticMedia?: boolean;
  };
};
export type YouTubeDeps = {
  dir: string;
  clientId: string;
  clientSecret: string;
  fetch?: typeof fetch;
  probe?: (file: string) => Promise<VideoFacts>;
  now?: () => number;
  wait?: (ms: number) => Promise<unknown>;
  log?: (message: string) => void;
};

export class YouTubeError extends Error {}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function formatEastern(time: string | number) {
  return new Date(time).toLocaleString("en-US", {
    timeZone: "America/New_York",
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  });
}

export function parsePublishTime(value: string, now: number) {
  const match = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d)(?::(\d\d))?(?:Z|[+-]\d\d:\d\d)$/.exec(value);
  if (!match) {
    throw new YouTubeError("Give the time with a time zone offset, like 2026-12-21T14:37:00-05:00.");
  }
  const [year, month, day] = match.slice(1, 4).map(Number);
  const calendar = new Date(Date.UTC(year, month - 1, day));
  const time = Date.parse(value);
  if (Number.isNaN(time) || calendar.getUTCMonth() !== month - 1 || calendar.getUTCDate() !== day) {
    throw new YouTubeError("That date or time doesn't exist.");
  }
  if (time < now + MIN_LEAD_MS) {
    throw new YouTubeError(`Choose a time at least 15 minutes from now. ${formatEastern(time)} is too soon.`);
  }
  return new Date(time).toISOString();
}

export function checkVideo({ width, height, seconds }: VideoFacts) {
  if (!(width > 0 && height > 0 && seconds > 0)) throw new YouTubeError("Couldn't read the video's size or length.");
  if (width > height) throw new YouTubeError(`Shorts must be vertical or square. This video is ${width}x${height}.`);
  if (seconds > MAX_SHORT_SECONDS) {
    throw new YouTubeError(`Shorts can be up to ${MAX_SHORT_SECONDS} seconds. This video is ${seconds.toFixed(1)} seconds.`);
  }
}

export async function probeVideo(file: string): Promise<VideoFacts> {
  const { stdout } = await promisify(execFile)("ffprobe", [
    "-v", "error", "-select_streams", "v:0",
    "-show_entries", "stream=width,height:stream_side_data=rotation:format=duration",
    "-of", "json", file,
  ]).catch(() => {
    throw new YouTubeError("ffprobe couldn't read that video.");
  });
  const { streams = [], format = {} } = JSON.parse(stdout) as {
    streams?: { width?: number; height?: number; side_data_list?: { rotation?: number }[] }[];
    format?: { duration?: string };
  };
  const { width = 0, height = 0, side_data_list: sideData = [] } = streams[0] ?? {};
  const turned = Math.abs(sideData.find(({ rotation }) => rotation !== undefined)?.rotation ?? 0) % 180 === 90;
  return { width: turned ? height : width, height: turned ? width : height, seconds: Number(format.duration) };
}

export function buildMetadata(request: UploadRequest, now: number) {
  const title = request.title.trim();
  const description = request.caption.trim();
  if (!title || [...title].length > 100) throw new YouTubeError("Give a title of 1 to 100 characters.");
  if (!description) throw new YouTubeError("The caption is empty.");
  if (Buffer.byteLength(description) > 5000) throw new YouTubeError("The caption is over YouTube's 5,000-byte limit.");
  if (/[<>]/.test(title + description)) throw new YouTubeError("YouTube doesn't allow < or > in titles or captions.");

  const privacy = request.privacy ?? "private";
  if (privacy !== "private" && privacy !== "unlisted" && privacy !== "public") {
    throw new YouTubeError("Privacy must be private, unlisted or public.");
  }
  if (request.at !== undefined && privacy !== "private") {
    throw new YouTubeError("Use either --at or --privacy. A scheduled video stays private until its time.");
  }
  const publishAt = request.at === undefined ? null : parsePublishTime(request.at, now);
  return {
    snippet: { title, description, categoryId: "22" },
    status: {
      privacyStatus: privacy as Privacy,
      selfDeclaredMadeForKids: false,
      ...(publishAt ? { publishAt } : {}),
    },
  };
}

async function readJson<T>(path: string, fallback: T): Promise<T> {
  let text;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return fallback;
    throw error;
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new YouTubeError(`${path} is damaged. Fix it before uploading, because it prevents double posts.`);
  }
}

async function writePrivate(path: string, value: unknown) {
  const temporary = `${path}.${process.pid}.tmp`;
  await writeFile(temporary, JSON.stringify(value, null, 2), { mode: 0o600 });
  await rename(temporary, path);
}

async function hashFile(file: string) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer);
  return hash.digest("hex");
}

async function apiError(response: Response) {
  const body = (await response.json().catch(() => null)) as
    | { error?: { message?: string; errors?: { reason?: string }[] } | string; error_description?: string }
    | null;
  const detail = typeof body?.error === "object" ? body.error.message : body?.error_description ?? body?.error;
  const reason = typeof body?.error === "object" ? body.error.errors?.[0]?.reason : undefined;
  const plain = (detail ?? response.statusText).replace(/<[^>]+>/g, "");
  return new YouTubeError(`YouTube said no (${response.status}${reason ? `, ${reason}` : ""}): ${plain}`);
}

export function createYouTube(deps: YouTubeDeps) {
  const { dir, clientId, clientSecret } = deps;
  const request = deps.fetch ?? fetch;
  const probe = deps.probe ?? probeVideo;
  const now = deps.now ?? Date.now;
  const wait = deps.wait ?? sleep;
  const log = deps.log ?? (() => {});
  const tokenPath = join(dir, "token.json");
  const uploadsPath = join(dir, "uploads.json");
  let access: { token: string; expires: number } | undefined;

  async function tokenRequest(fields: Record<string, string>) {
    const response = await request(TOKEN_URL, {
      method: "POST",
      body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, ...fields }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw await apiError(response);
    return (await response.json()) as { access_token: string; expires_in: number; refresh_token?: string; scope?: string };
  }

  async function accessToken() {
    if (access && access.expires > now() + 60_000) return access.token;
    const saved = await readJson<{ refreshToken?: string }>(tokenPath, {});
    if (!saved.refreshToken) throw new YouTubeError("Not signed in. Run: npm run youtube -- auth");
    const result = await tokenRequest({ grant_type: "refresh_token", refresh_token: saved.refreshToken });
    access = { token: result.access_token, expires: now() + result.expires_in * 1000 };
    return access.token;
  }

  async function get<T>(path: string) {
    const response = await request(`${API_URL}/${path}`, {
      headers: { Authorization: `Bearer ${await accessToken()}` },
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw await apiError(response);
    return (await response.json()) as T;
  }

  async function checkChannel() {
    const { items = [] } = await get<{ items?: { id: string; snippet?: { title?: string } }[] }>(
      "channels?part=id,snippet&mine=true",
    );
    const channel = items.find(({ id }) => id === YOUTUBE_CHANNEL_ID);
    if (!channel) {
      const found = items.map(({ id, snippet }) => `${snippet?.title ?? "unnamed"} (${id})`).join(", ") || "no channel";
      throw new YouTubeError(`Wrong channel. Signed in to ${found}, not Mikeypar (${YOUTUBE_CHANNEL_ID}).`);
    }
    return { id: channel.id, title: channel.snippet?.title ?? "" };
  }

  async function signIn(openBrowser: (url: string) => void, timeoutMs = 10 * 60_000) {
    const state = randomBytes(24).toString("base64url");
    const verifier = randomBytes(48).toString("base64url");
    const { code, redirect } = await new Promise<{ code: string; redirect: string }>((resolve, reject) => {
      let redirectUri = "";
      const finish = (action: () => void) => {
        clearTimeout(timer);
        server.close();
        action();
      };
      const server = createServer((incoming, reply) => {
        const url = new URL(incoming.url ?? "/", "http://127.0.0.1");
        if (url.pathname !== "/" || url.searchParams.get("state") !== state) {
          reply.writeHead(404, { Connection: "close" }).end();
          return;
        }
        const received = url.searchParams.get("code");
        reply
          .writeHead(200, { "Content-Type": "text/plain; charset=utf-8", Connection: "close" })
          .end(received ? "Approved. You can close this tab and go back to Claude." : "Not approved. You can close this tab.");
        finish(() => received
          ? resolve({ code: received, redirect: redirectUri })
          : reject(new YouTubeError(`Sign-in wasn't approved (${url.searchParams.get("error") ?? "no code"}).`)));
      });
      const timer = setTimeout(
        () => finish(() => reject(new YouTubeError("Sign-in timed out. Run auth again."))),
        timeoutMs,
      );
      server.on("error", (error) => finish(() => reject(error)));
      server.listen(0, "127.0.0.1", () => {
        const address = server.address();
        redirectUri = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`;
        openBrowser(`https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
          client_id: clientId,
          redirect_uri: redirectUri,
          response_type: "code",
          scope: YOUTUBE_SCOPES.join(" "),
          access_type: "offline",
          prompt: "consent",
          state,
          code_challenge: createHash("sha256").update(verifier).digest("base64url"),
          code_challenge_method: "S256",
        })}`);
      });
    });

    const result = await tokenRequest({
      grant_type: "authorization_code", code, code_verifier: verifier, redirect_uri: redirect,
    });
    const granted = new Set((result.scope ?? "").split(" "));
    if (!YOUTUBE_SCOPES.every((scope) => granted.has(scope))) {
      throw new YouTubeError("Every YouTube permission is needed. Run auth again and tick every box.");
    }
    if (!result.refresh_token) throw new YouTubeError("Google didn't return a lasting sign-in. Run auth again.");
    access = { token: result.access_token, expires: now() + result.expires_in * 1000 };
    const channel = await checkChannel(); // before saving, so a wrong channel is never kept
    await mkdir(dir, { recursive: true, mode: 0o700 });
    await writePrivate(tokenPath, { refreshToken: result.refresh_token });
    return channel;
  }

  async function getVideo(id: string) {
    if (!/^[\w-]{11}$/.test(id)) throw new YouTubeError("That isn't a YouTube video ID.");
    const { items = [] } = await get<{ items?: YouTubeVideo[] }>(`videos?part=snippet,status&id=${id}`);
    return items[0] ?? null;
  }

  /** Moves a video that is still waiting to go public. Anything already out, or never scheduled, is refused. */
  async function reschedule(id: string, at: string) {
    const publishAt = parsePublishTime(at, now());
    await checkChannel();
    const before = await getVideo(id);
    if (!before) throw new YouTubeError("YouTube has no video with that ID.");
    if (before.snippet?.channelId !== YOUTUBE_CHANNEL_ID) throw new YouTubeError("That video isn't on the Mikeypar channel.");
    const { privacyStatus, publishAt: oldTime, license, embeddable, publicStatsViewable, selfDeclaredMadeForKids, containsSyntheticMedia } =
      before.status ?? {};
    if (privacyStatus !== "private" || !oldTime) {
      throw new YouTubeError(`Only a scheduled video can be moved. This one is ${privacyStatus} and not scheduled.`);
    }
    if (Date.parse(oldTime) <= now()) throw new YouTubeError("That video is going public now, so it can't be moved.");

    // YouTube resets any status setting left out of an update, so the current ones are sent back with the new time.
    const response = await request(`${API_URL}/videos?part=status`, {
      method: "PUT",
      headers: { Authorization: `Bearer ${await accessToken()}`, "Content-Type": "application/json; charset=UTF-8" },
      body: JSON.stringify({
        id,
        status: { privacyStatus, publishAt, license, embeddable, publicStatsViewable, selfDeclaredMadeForKids, containsSyntheticMedia },
      }),
      signal: AbortSignal.timeout(30_000),
    });
    if (response.status === 403) {
      const error = await apiError(response);
      throw new YouTubeError(`${error.message}\nIf this is about permissions, run: npm run youtube -- auth`);
    }
    if (!response.ok) throw await apiError(response);

    // YouTube can show the old time for a few seconds after saving the new one.
    for (let attempt = 0; ; attempt++) {
      const video = await getVideo(id);
      const saved = video?.status;
      if (video && saved?.privacyStatus === "private" && saved.publishAt && Date.parse(saved.publishAt) === Date.parse(publishAt)) {
        return { video, from: oldTime };
      }
      if (attempt === 5) {
        throw new YouTubeError(
          `YouTube accepted the change but still shows ${saved?.publishAt ?? "no time"} (${saved?.privacyStatus}). Run status in a minute to check it.`,
        );
      }
      await wait(1000 * 2 ** attempt);
    }
  }

  async function lock() {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const path = join(dir, "lock");
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const handle = await open(path, "wx", 0o600);
        await handle.writeFile(String(process.pid));
        await handle.close();
        return () => rm(path, { force: true });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        const pid = Number(await readFile(path, "utf8").catch(() => ""));
        let running = true;
        try {
          if (pid) process.kill(pid, 0);
        } catch (failure) {
          running = (failure as NodeJS.ErrnoException).code !== "ESRCH";
        }
        if (running) throw new YouTubeError(`Another upload is running. If that's wrong, delete ${path}.`);
        await rm(path, { force: true });
      }
    }
    throw new YouTubeError("Couldn't start, because another upload is starting.");
  }

  async function startSession(metadata: ReturnType<typeof buildMetadata>, size: number) {
    const response = await request(UPLOAD_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${await accessToken()}`,
        "Content-Type": "application/json; charset=UTF-8",
        "X-Upload-Content-Type": "video/mp4",
        "X-Upload-Content-Length": String(size),
      },
      body: JSON.stringify(metadata),
      signal: AbortSignal.timeout(60_000),
    });
    if (!response.ok) throw await apiError(response);
    const location = response.headers.get("location");
    const url = location ? URL.parse(location) : null;
    if (url?.protocol !== "https:" || !url.hostname.endsWith(".googleapis.com")) {
      throw new YouTubeError("YouTube didn't return an upload address.");
    }
    return url.href;
  }

  /** Sends the file, asking YouTube how much it has after any interruption. Returns the finished video. */
  async function sendFile(file: string, size: number, sessionUrl: string, resuming: boolean) {
    const handle = await open(file, "r");
    let askFirst = resuming;
    let offset = 0;
    let failures = 0;
    try {
      for (;;) {
        let response: Response;
        try {
          let body: Uint8Array<ArrayBuffer> | undefined;
          let range = `bytes */${size}`;
          if (!askFirst) {
            const length = Math.min(CHUNK_BYTES, size - offset);
            const chunk = new Uint8Array(length);
            const { bytesRead } = await handle.read(chunk, 0, length, offset);
            if (bytesRead !== length) throw new YouTubeError("The video file changed during the upload.");
            body = chunk;
            range = `bytes ${offset}-${offset + length - 1}/${size}`;
          }
          response = await request(sessionUrl, {
            method: "PUT",
            headers: { Authorization: `Bearer ${await accessToken()}`, "Content-Range": range },
            body,
            redirect: "manual", // 308 means "keep going" here
            signal: AbortSignal.timeout(180_000),
          });
          if (response.status === 200 || response.status === 201) {
            const video = (await response.json()) as YouTubeVideo;
            if (!video.id) throw new Error("no video ID in the reply");
            return video;
          }
        } catch (error) {
          if (error instanceof YouTubeError) throw error;
          if (++failures > MAX_FAILURES) {
            throw new YouTubeError("The connection kept dropping. Run the same command again to continue this upload.");
          }
          log(`Connection problem. Checking what YouTube received (try ${failures}).`);
          await wait(1000 * 2 ** failures);
          askFirst = true;
          continue;
        }
        if (response.status === 308) {
          const received = /^bytes=0-(\d+)$/.exec(response.headers.get("range") ?? "");
          const next = received ? Number(received[1]) + 1 : 0;
          if (next > offset) failures = 0;
          else if (!askFirst && ++failures > MAX_FAILURES) throw new YouTubeError("YouTube stopped accepting the upload.");
          if (next >= size) {
            if (++failures > MAX_FAILURES) throw new YouTubeError("YouTube has the file but hasn't confirmed it. Run the same command again.");
            await wait(1000 * 2 ** failures);
            askFirst = true;
            continue;
          }
          offset = next;
          askFirst = false;
          log(`Uploaded ${Math.round((offset / size) * 100)}%`);
          continue;
        }
        if (response.status >= 500 || response.status === 429) {
          if (++failures > MAX_FAILURES) {
            throw new YouTubeError("YouTube is having trouble. Run the same command again to continue this upload.");
          }
          await wait(1000 * 2 ** failures);
          askFirst = true;
          continue;
        }
        if (response.status === 404 || response.status === 410) {
          throw new YouTubeError(
            "That upload has expired. Check YouTube Studio for the video first. If it isn't there, run again with --force.",
          );
        }
        throw await apiError(response);
      }
    } finally {
      await handle.close();
    }
  }

  async function prepare(upload: UploadRequest) {
    const metadata = buildMetadata(upload, now());
    const info = await stat(upload.file).catch(() => null);
    if (!info?.isFile() || !info.size || !/\.mp4$/i.test(upload.file)) throw new YouTubeError("Choose an MP4 file that exists.");
    const facts = await probe(upload.file);
    checkVideo(facts);
    const hash = await hashFile(upload.file);
    const records = await readJson<UploadRecord[]>(uploadsPath, []);
    const previous = records.filter((record) => record.hash === hash).at(-1);
    const fingerprint = JSON.stringify(metadata);
    const resume = !upload.force && previous?.status === "uploading" ? previous : undefined;
    if (previous?.status === "done" && !upload.force) {
      throw new YouTubeError(
        `This video was already uploaded as ${previous.videoId} ("${previous.title}"). Use --force only if you want a second copy.`,
      );
    }
    if (resume && resume.metadata !== fingerprint) {
      throw new YouTubeError(
        "An unfinished upload of this video has a different title, caption, time or privacy. Use the same details to continue it, or check Studio and use --force to start over.",
      );
    }
    return { metadata, size: info.size, facts, hash, records, fingerprint, resume };
  }

  async function upload(input: UploadRequest) {
    const unlock = await lock();
    try {
      const { metadata, size, hash, records, fingerprint, resume } = await prepare(input);
      await checkChannel();
      const record: UploadRecord = resume ?? {
        hash,
        file: basename(input.file),
        size,
        metadata: fingerprint,
        title: metadata.snippet.title,
        publishAt: metadata.status.publishAt ?? null,
        privacy: metadata.status.privacyStatus,
        startedAt: new Date(now()).toISOString(),
        status: "uploading",
        sessionUrl: await startSession(metadata, size),
      };
      if (!resume) records.push(record);
      else log("Continuing an earlier upload of this video.");
      await writePrivate(uploadsPath, records); // saved before any video is sent, so a crash can't cause a repeat
      if (!record.sessionUrl) throw new YouTubeError("The saved upload is missing its address. Check Studio, then use --force.");

      const { id } = await sendFile(input.file, size, record.sessionUrl, Boolean(resume));
      record.status = "done";
      record.videoId = id;
      delete record.sessionUrl;
      await writePrivate(uploadsPath, records);

      const warnings: string[] = [];
      const video = await getVideo(id).catch((error) => {
        warnings.push(`Uploaded, but couldn't read it back: ${messageOf(error)}`);
        return null;
      });
      if (!video && !warnings.length) warnings.push("Uploaded, but YouTube doesn't list it yet. Check it in Studio.");
      if (video) {
        const { privacyStatus, publishAt } = video.status ?? {};
        if (privacyStatus !== record.privacy) warnings.push(`Privacy is ${privacyStatus}, not ${record.privacy}.`);
        if ((publishAt ? Date.parse(publishAt) : 0) !== (record.publishAt ? Date.parse(record.publishAt) : 0)) {
          warnings.push(`Publish time is ${publishAt ?? "not set"}, not ${record.publishAt ?? "unset"}.`);
        }
        if (video.snippet?.title !== metadata.snippet.title) warnings.push("The title doesn't match.");
        if (video.snippet?.description !== metadata.snippet.description) warnings.push("The caption doesn't match.");
      }
      return { id, video, warnings };
    } finally {
      await unlock();
    }
  }

  return { signIn, checkChannel, getVideo, reschedule, prepare, upload };
}
