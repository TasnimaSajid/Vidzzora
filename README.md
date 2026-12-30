# Vidzzora

A web app that turns a topic into a narrated, captioned video made from still images, and posts it to a connected YouTube channel.

The code is being added to this repository in parts.

| Part | Status |
| --- | --- |
| 1. Database: tables, relationships, migrations | added |
| 2. Login, roles, users and activity log | added |
| 3. Projects, scenes and script writing | added |
| 4. Video engine (Python) | added |
| 5. YouTube channels and uploads | added |
| 6. Rendering, pictures, voices, schedules, API tests | added |
| 7. React frontend | added |
| 8. Deployment | next |

## Set up the backend

You need [Node.js 22](https://nodejs.org) and either Docker Desktop or your own PostgreSQL 16.

```bash
docker compose up -d
cd backend
cp .env.example .env      # set DB_PASSWORD (vidzzora with Docker), JWT_SECRET and TOKEN_ENCRYPTION_KEY
npm install
npm run migration:run     # creates every table
npm run seed              # sample accounts and projects
npm run build
npm start                 # API on http://localhost:3000/api
```

## Set up the video engine

See [engine/README.md](engine/README.md). It needs Python 3.11 or newer and FFmpeg.

## Set up the frontend

```bash
cd frontend
cp .env.example .env
npm install
npm run dev               # app on http://localhost:5173
```

## Starter accounts (seed data)

| Role | Email | Password |
| --- | --- | --- |
| Admin | admin@vidzzora.local | Admin@12345 |
| Creator | sara@vidzzora.local | Creator@12345 |
| Creator | omar@vidzzora.local | Creator@12345 |

## Checks

```bash
cd backend
npm run lint
npm run build
npm test
npm run test:e2e          # security tests, needs a seeded test database
npm run test:api          # Postman collection, needs the seeded API running
cd ../engine && python -m pytest -q
cd ../frontend && npm run lint && npm test
```

## Database

The tables, created by the migrations in `backend/src/database/migrations/`:

`users` 1-n `video_projects` 1-n `scenes`; `video_projects` 1-n `render_jobs` and `publications`; `users` 1-n `channels` 1-n `publications`; `schedules` link a user, a channel and a `style_presets` row, and own the projects they create; `audit_logs` n-1 `users`; `plans` 1-n `users`; `style_covers` 1-1 `style_presets`; `app_settings` is one row; `page_views` counts page openings per day.
