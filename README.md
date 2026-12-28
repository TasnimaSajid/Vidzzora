# Vidzzora

A web app that turns a topic into a narrated, captioned video made from still images, and posts it to a connected YouTube channel.

The code is being added to this repository in parts.

| Part | Status |
| --- | --- |
| Database: tables, relationships, migrations | added |
| Login, roles, users and activity log | next |
| Projects, scenes and script writing | planned |
| Video engine (Python) | planned |
| Rendering, pictures and voices | planned |
| Channels, uploads and schedules, API tests | planned |
| React frontend | planned |
| Browser tests, deployment and guides | planned |

## Technology

- Backend: Node.js with NestJS and TypeScript
- Database: PostgreSQL 16 with TypeORM
- Checks: ESLint, Jest and GitHub Actions

## Folders

```
backend/src/config/       settings read from environment variables
backend/src/common/       guards, decorators, error format and helpers shared by every module
backend/src/database/     connection and migrations
backend/src/*/*.entity.ts one file per table, next to the module that uses it
.github/workflows/        lint, build, tests and migrations on every push
```

## Database

`users` 1-n `video_projects` 1-n `scenes`; `video_projects` 1-n `render_jobs` and `publications`; `users` 1-n `channels` 1-n `publications`; `schedules` link a user, a channel and a `style_presets` row; `audit_logs` n-1 `users`; `plans` 1-n `users`; `style_covers` 1-1 `style_presets`; `app_settings` is one row; `page_views` counts page openings per day.

## Create the database

You need [Node.js 22](https://nodejs.org) and either Docker Desktop or your own PostgreSQL 16.

```bash
docker compose up -d
cd backend
cp .env.example .env      # with Docker, set DB_PASSWORD=vidzzora
npm install
npm run migration:run     # creates every table
```

## Checks

```bash
cd backend
npm run lint
npm run build
npm test
```
