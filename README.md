# short-form-content-scheduler

A local Next.js dashboard for viewing the publishing channels connected to Buffer.

## Run locally

Use Node.js 24 LTS. Copy `.env.example` to `.env.local` if you haven’t already, then set `BUFFER_API_KEY` in `.env.local`.

```sh
npm ci
npm run dev
```

Open [http://127.0.0.1:3000](http://127.0.0.1:3000). The app listens on localhost and loads the channel list on the server. Add owner authentication before exposing the dashboard beyond localhost.

## Checks

```sh
npm run lint
npm run typecheck
npm run build
npm run buffer:smoke -- channels
```

Run `npm run buffer:smoke -- --help` for the upload, draft, scheduling, and status commands.
