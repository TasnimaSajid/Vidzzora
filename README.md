# Vidzzora

A web app that turns a topic into a narrated, captioned video made from still images, and posts it to a connected YouTube channel on a daily calendar. Formats: stickman stories, book reviews, stories, image timelines, explainers (including coding) and documentaries, in 16:9 or 9:16 for Shorts and Reels.

Everything is free or open source. Videos are made by **vidforge** (the `engine/` folder, Python). The web app (`backend/` NestJS, `frontend/` React) adds accounts, roles, projects, channels, schedules and an audit log around it.

```
frontend/   React (Vite) web app
backend/    NestJS REST API, PostgreSQL through TypeORM
engine/     vidforge: script.json -> voice -> images -> captions -> clips -> final.mp4, with a local API (vf serve)
scripts/    setup, start, database backup and restore, whole-app tests, smoke test
deploy/     the same app on a public server: HTTPS, database, engine, backups, rollback
postman/    API test collection (39 requests, 74 assertions)
.github/    CI: lint, build, unit, browser, Postman and engine tests, unsafe packages
```

## How a video moves through the app

1. A **Creator** creates a project from a style preset, then generates a script (or writes scenes by hand).
2. **Gate 1:** the creator approves the script. The API refuses to render anything unapproved.
3. The render runs in the engine. It stops at **Gate 2**: the creator looks at every scene picture, makes weak ones again (with a new prompt if wanted), then accepts.
4. The finished video is booked on a connected YouTube channel, at most one upload a day per channel by default.
5. A **daily schedule** makes each video by itself the day before it posts, from a topic list: it writes the script, rewrites it until every rule passes, renders and accepts the pictures. Each schedule either posts the finished video on its day by itself, or asks the creator first and posts only once they approve it. They can also start the whole series at once. When a free service is busy or the day's pictures are used up it tries again later. The creator can take a video over at any time.

Every create, update and delete is written to the audit log, which only Admins can read.

The live application is at https://vidzzora.com.

## Setup

You need: [Node.js 22](https://nodejs.org), [Python 3.11+](https://www.python.org/downloads/) (tick "Add python.exe to PATH"), [PostgreSQL 16](https://www.postgresql.org/download/) (or Docker Desktop) and FFmpeg (`winget install Gyan.FFmpeg`).

```
setup.bat        Windows: double-click, or run in a terminal      (macOS/Linux: node scripts/setup.mjs)
start.bat        starts the engine, the backend and the frontend  (macOS/Linux: node scripts/start.mjs)
```

`setup` is safe to run again. It writes the three `.env` files with generated secrets, installs the packages, downloads the Kokoro voice model (about 350 MB, once) and the voice-cloning model (about 95 MB, once), creates the database (it asks for your `postgres` password if the app's database does not exist yet), creates the tables and adds the starter data. `start` then opens http://localhost:5173.

### If Windows blocks the video engine

On some Windows 11 PCs, Smart App Control stops the engine with "An Application Control policy has blocked this file". Run the engine in Docker instead; nothing else changes.

1. Install [Docker Desktop](https://www.docker.com/products/docker-desktop/) and open it once so it is running.
2. Add this line to `backend/.env`: `ENGINE_RUNNER=docker`
3. Run `start` as usual. The first start builds the engine (5 to 10 minutes); later starts take seconds.

Videos, pictures and the voice model stay in `engine/data` and `engine/models` on your PC.

<details>
<summary>The same steps by hand</summary>

```bash
# 1. Database
docker compose up -d            # or create a "vidzzora" user and database in your own PostgreSQL 16

# 2. Engine
cd engine
python -m venv .venv
.venv\Scripts\python -m pip install -e .        # macOS/Linux: .venv/bin/python
cp .env.example .env            # set VF_API_TOKEN to any long random text
# download both Kokoro files into engine/models/kokoro/ (links in engine/README.md)
.venv\Scripts\python src/vidforge/clone_model.py models/pocket-tts   # voice cloning
.venv\Scripts\vf serve                           # API on http://127.0.0.1:8765

# 3. Backend (new terminal)
cd backend
cp .env.example .env            # set DB_PASSWORD, JWT_SECRET, TOKEN_ENCRYPTION_KEY and the same VF_API_TOKEN
npm install
npm run migration:run
npm run seed
npm run build && npm start      # API on http://localhost:3000/api

# 4. Frontend (new terminal)
cd frontend
cp .env.example .env            # VITE_API_URL=/api (Vite proxies /api to :3000)
npm install
npm run dev                     # app on http://localhost:5173
```

</details>

### What is real, and what each part needs

Everything runs for real by default. The dashboard shows a "Finish setting up" card while a part is not ready.

| Part | How it works | What it needs from you |
| --- | --- | --- |
| Voice | Kokoro, on your own computer | nothing (setup downloads the model) |
| Your own cloned voice | Pocket TTS by Kyutai (CC BY 4.0), on your own computer, no graphics card | nothing (setup downloads the model); half a minute of your speech |
| Captions, pan and zoom, assembly | FFmpeg, on your own computer | FFmpeg installed |
| Code slides, timeline dates | drawn by the engine | nothing |
| Images | Pollinations FLUX, free, no account | internet. For steadier pictures add free Cloudflare keys to `engine/.env` |
| Scripts | the free keyless text service, or Gemini when `GEMINI_API_KEY` is set in `backend/.env` | internet. A free Gemini key from https://aistudio.google.com/apikey gives better scripts |
| YouTube upload | YouTube Data API v3, resumable upload | your own OAuth client ID and secret from Google Cloud, with the YouTube Data API v3 switched on, in `backend/.env` |

Free services have rate limits and can change. When one is busy the app says so and nothing is lost: finished voice, pictures and clips are kept, and "Start render" continues from where it stopped.

**Test mode.** `ENGINE_MODE=fake`, `SCRIPT_PROVIDER=fake` and `YOUTUBE_MODE=fake` in `backend/.env` replace each part with a stand-in that needs no internet, Python or keys. CI and the Postman run use it. It makes no real video.

### Screens

The React app (Vite, TypeScript, React Router, Context for auth, theme and toasts) has a light and dark theme and works down to phone width.

| Screen | Who | What it does |
| --- | --- | --- |
| Login, Register | everyone | real JWT login, field errors, demo-account buttons |
| Dashboard | creator | counts, review queue, next uploads, live render progress |
| Projects | creator | search, filter by status, format and length, grid or list, pages |
| New / edit project | creator | pick a style preset, title, topic, length |
| Project workspace | owner | 1 script (write, edit, reorder, approve), 2 render, 3 review images, 4 video and upload |
| Channels | creator | connect YouTube, daily upload limit, disconnect |
| Schedules | creator | daily series with a topic list, pause, run now |
| Account | creator | change the password, delete the account |
| Uploads | creator | booked and finished uploads by day |
| Overview | admin only | creators, sign-ups, finished and stopped videos, whether the services work, latest problems |
| Users | admin only | roles, plan, how much each person makes, block an account |
| Styles | admin only | add a style from a base style, voice and cover picture, make a test video, switch it on |
| Plans | admin only | names, prices, limits and styles of the subscription plans (no payments yet, limits not enforced) |
| Settings | admin only | open or close sign-ups, announcement, own password |
| Activity log | admin only | audit trail with filters |

The admin account runs the product. It makes no videos, connects no channel, and cannot open or change creators' videos.

### Starter accounts (seed data)

| Role | Email | Password |
| --- | --- | --- |
| Admin | admin@vidzzora.local | Admin@12345 |
| Creator | sara@vidzzora.local | Creator@12345 |
| Creator | omar@vidzzora.local | Creator@12345 |

## Tests

```bash
cd backend
npm run lint
npm test            # unit tests
npm run test:api    # Postman collection through Newman; needs the seeded API running
cd ../frontend && npm run lint && npm test
cd ../engine && python -m pytest -q
cd ..
node scripts/test-app.mjs security   # one user attacking another, on a throwaway database
node scripts/test-app.mjs browser    # phone, tablet and desktop, slow internet, offline, accessibility
node scripts/test-restore.mjs        # puts the newest backup into a throwaway database
node scripts/smoke.mjs https://...   # a running site, after an update; only reads
cd backend && npm run eval -- 2      # script quality with the real AI services; uses the free daily allowance
```

Once the project is on GitHub, Actions runs all of these except the restore test and `eval` on every push and pull request, and once a week.

## API

All routes are under `/api` and need `Authorization: Bearer <token>` unless marked public. Errors always have the shape `{ statusCode, error, message, details?, path, timestamp }`.

| Module | Routes |
| --- | --- |
| Auth | `POST /auth/register` (public), `POST /auth/login` (public), `POST /auth/forgot-password`, `/auth/reset-password`, `/auth/confirm-email`, `/auth/confirm-email/resend` (public), `POST /auth/logout`, `POST /auth/password`, `GET /auth/me` |
| Account | `POST /account/delete` (asks for the password; removes the account and everything in it) |
| Projects | `GET /projects?search&status&format&aspect&page&limit`, `POST /projects`, `GET/PATCH/DELETE /projects/:id`, `POST /projects/:id/generate-script`, `GET /projects/:id/lint`, `POST /projects/:id/autopilot`, `POST /projects/:id/fix-scenes`, `POST /scenes/:id/rewrite`, `POST /projects/:id/approve` |
| Scenes | `GET/POST /projects/:id/scenes`, `PATCH/DELETE /scenes/:id` |
| Render | `POST /projects/:id/render` (202), `POST /projects/:id/accept-images`, `GET /projects/:id/render-jobs`, `GET /render-jobs/:id`, `GET /projects/:id/media`, `POST /projects/:id/scenes/:index/regen-image` (202), `GET /projects/:id/media/scene/:index`, `/media/video`, `/media/thumbnail/:n` (picture and video links, checked by a short-lived `?t=` token) |
| System | `GET /health` (public), `GET /dashboard`, `GET /system/status` |
| Channels | `GET /channels`, `GET /channels/youtube/connect`, `GET /channels/youtube/callback` (public, signed state and a browser cookie), `GET/PATCH/DELETE /channels/:id` |
| Publishing | `GET /publications`, `POST /projects/:id/publications`, `POST /projects/:id/post-review`, `DELETE /publications/:id` |
| Schedules | `GET/POST /schedules`, `GET/PATCH/DELETE /schedules/:id`, `POST /schedules/:id/run-now`, `POST /schedules/:id/run-all` |
| Presets | `GET /presets`, `GET /presets/:id`; `GET /presets/:id/cover` (public); Admin: `GET /presets/options`, `POST /presets`, `PATCH/DELETE /presets/:id`, `PUT/DELETE /presets/:id/cover` |
| Admin | `GET /admin/overview`, `POST /admin/hand-over`, `GET/POST /admin/plans`, `PATCH/DELETE /admin/plans/:id`, `GET/PATCH /admin/settings`, `GET/POST /admin/style-tests`, `GET /admin/users`, `GET/PATCH /admin/users/:id`, `GET /admin/audit-logs?actorId&action&entityType&entityId&from&to&search` |
| Monitoring | `GET /health/ready` (public: database and engine), `POST /visits`, `POST /browser-errors` (public, limited per address), `GET /admin/visits?days` |
| Settings | `GET /settings` (public: sign-ups open, announcement), `POST /auth/password` |
| Other | `GET /health` (public), `GET /dashboard` |

## Database

The tables, created by the migrations in `backend/src/database/migrations/`:

`users` 1-n `video_projects` 1-n `scenes`; `video_projects` 1-n `render_jobs` and `publications`; `users` 1-n `channels` 1-n `publications`; `schedules` link a user, a channel and a `style_presets` row, and own the projects they create; `audit_logs` n-1 `users`; `plans` 1-n `users`; `style_covers` 1-1 `style_presets`; `app_settings` is one row; `page_views` counts page openings per day.

## Limits of "free"

- YouTube only uploads after the channel owner signs in with Google. Each user connects their own channel and sees only their own. New uploads are private unless the user picks another visibility.
- YouTube's default quota is 100 uploads a day for the whole app, shared by all users.
- The keyless image service sends one picture every few seconds, so a 10-minute video (about 75 pictures) takes roughly 10 to 15 minutes of image time. Cloudflare's free allowance is faster and covers about one long video or six shorts a day. Code slides and book covers are drawn locally and use no image credits.
- Every creator connects their own free Cloudflare account on the Images page before their first video, and uses only its allowance (about 95 pictures a day, from 00:00 UTC). Without one, a render does not start, and scheduled videos wait until it is connected. Code explainer videos need no account, because the engine draws them. Admins may use the app's own account in `engine/.env`. When the allowance is used up a render pauses, finished pictures are kept, and "Start render" continues it the next day. Pasting an account ID and token always works; the login button needs a Cloudflare OAuth client in `backend/.env`.
- Free services can change their limits or stop. Both the image and the script service sit behind one small class each, so swapping one is a single file.
- Instagram posting is not connected (it needs a Business account and Meta app review). Download the 9:16 video and post it from the app.
