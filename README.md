# short-form-content-scheduler

A local Next.js dashboard for viewing connected Buffer channels and saving Instagram Reel, TikTok video, and YouTube Shorts drafts.

## Run locally

Use Node.js 24 LTS. Copy `.env.example` to `.env.local` if you haven’t already, then set `BUFFER_API_KEY` in `.env.local`.

```sh
npm ci
npm run dev
```

Open [http://127.0.0.1:3000](http://127.0.0.1:3000). The app listens on localhost and loads the channel list on the server. Add owner authentication before exposing the dashboard beyond localhost.

Choose an MP4 of up to 300 MB, select destinations, and save drafts. Add a title and choose visibility when YouTube is selected. The app uploads the video once to Buffer and reports a result for each destination. Review saved drafts below the composer. Choose a future local time to schedule an existing draft through Buffer.

Open **Calendar** to see scheduled and published posts across connected channels by local week.

## Checks

```sh
npm run lint
npm run typecheck
npm run build
npm run buffer:smoke -- channels
```

Run `npm run buffer:smoke -- --help` for the upload, draft, scheduling, and status commands.
