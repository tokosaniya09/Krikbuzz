# KrikBuzz — Project Log

A handoff file so any developer or AI can continue from here.

---

## Current Status

- **Phase 1: Setup and Schema** — **Done**
- **Phase 2: Auth** — Next
- **Phase 3–8** — Not started

---

## How to Run

**Environment variables** (copy `.env.example` to `.env` and fill in):
- `NODE_ENV` — `development` or `production`
- `PORT` — server port (default `3000`)
- `DATABASE_URL` — libSQL/SQLite connection string (e.g., `file:./dev.db`)
- `JWT_SECRET` — signing secret (min 32 chars in production)
- `SEED_ADMIN_PASSWORD` — password for the seeded admin account
- `LLM_BASE_URL` — OpenAI-compatible base URL
- `LLM_API_KEY` — API key for LLM provider
- `LLM_MODEL` — model name to use

**Commands** (run from repo root):
```bash
# Install all workspaces
npm install

# Generate Drizzle migration (run after schema changes)
cd server && npm run db:generate

# Apply migration
cd server && npm run db:migrate

# Seed database (demo match + admin user)
cd server && npm run db:seed

# Start dev server (hot reload)
cd server && npm run dev
```

**Verification** (while server runs):
```bash
curl http://localhost:3000/api/health
# → {"status":"ok"}

curl http://localhost:3000/api/matches
# → list with demo match

curl -X POST http://localhost:3000/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"admin@krikbuzz.dev","password":"admin123"}'
# → JWT + user object
```

---

## Phase History

### Phase 1 — Setup and Schema (2026-12-22)

**Built:**
- Monorepo with npm workspaces: `web/`, `server/`, `shared/`
- `@krikbuzz/shared`: TypeScript types for User, Match, Ball, Prediction, Scoreboard, WSMessage, REST payloads, API contract
- Drizzle schema (`server/src/db/schema.ts`) — 6 tables with constraints & indexes
- Migration `0000_free_zodiak.sql` generated and applied to SQLite (`dev.db`)
- Seed script creates demo match (`id="demo"`, status `live`) and admin user (`admin@krikbuzz.dev`)
- REST API (Express):
  - `GET /api/health`
  - `GET /api/matches`, `/:id`, `/:id/balls?since`, `/:id/leaderboard`
  - `POST /api/auth/signup`, `/api/auth/login` (bcrypt + JWT)
- WebSocket server (`/ws?matchId=demo&since=X`) with replay and over-state push
- `.env.example`, `.gitignore`

**Key files:**
- `docs/decisions.md` — 10 architectural decisions
- `shared/src/index.ts` — shared types
- `server/src/db/schema.ts` — Drizzle schema
- `server/src/db/seed.ts` — seed script
- `server/src/routes/health.ts`, `auth.ts`, `matches.ts` — REST handlers
- `server/src/ws/handler.ts` — WebSocket logic
- `server/src/index.ts` — Express + WS entry point

**Verified:**
- `npm install` → all workspaces install
- `npm run db:generate && npm run db:migrate` → migration applied
- `npm run db:seed` → demo match + admin created
- `npm run dev` → server starts on `:3000`
- All REST endpoints return expected JSON
- WebSocket connects and accepts subscription

---

## Errors and Fixes

### [2026-12-22] better-sqlite3 fails to compile on Node 26
- **Symptom:** `npm install` fails in `server/` with C++20 errors from `better-sqlite3@9.6.0` (esbuild version mismatch)
- **Cause:** `better-sqlite3` native addon incompatible with Node 26
- **Fix:** Switched to `@libsql/client` (Turso's libSQL) which supports Node 26 and works with Drizzle's SQLite dialect
  - Updated `server/package.json`: `better-sqlite3` → `@libsql/client`
  - Updated `drizzle.config.ts`: dialect `'postgresql'` → `'sqlite'`
  - Updated `schema.ts`: `pgTable` → `sqliteTable`, enums, integer modes, text PKs with `randomUUID()`
  - Updated `db/index.ts`: `drizzle-orm/postgres-js` → `drizzle-orm/libsql`, `createClient` from `@libsql/client`
  - Updated `seed.ts`: use `randomUUID()` for user IDs
  - Updated `env.ts`: `DATABASE_URL` default `'sqlite:./dev.db'` → `'file:./dev.db'`
- **Prevention:** Use libSQL/SQLite for Node 26+; avoid native addons unless tested on target Node version

### [2026-12-22] Drizzle migration fails with "URL_SCHEME_NOT_SUPPORTED"
- **Symptom:** `npm run db:migrate` errors: `The client supports only "libsql:", "wss:", "ws:", "https:", "http:" and "file:" URLs, got "sqlite:"`
- **Cause:** libSQL client doesn't accept `sqlite:` scheme; requires `file:` for local files
- **Fix:** Changed `DATABASE_URL` default in `server/src/utils/env.ts` from `sqlite:./dev.db` to `file:./dev.db`
- **Prevention:** Use `file:` scheme for local SQLite with libSQL client

### [2026-12-22] Signup fails with "NOT NULL constraint failed: users.id"
- **Symptom:** `POST /api/auth/signup` returns 500, SQLite error `NOT NULL constraint failed: users.id`
- **Cause:** `users.id` is text PK without default; insert didn't supply an ID
- **Fix:** Added `import { randomUUID } from 'crypto'` in `server/src/routes/auth.ts` and include `id: randomUUID()` in insert values
- **Prevention:** Always generate UUIDs for text PKs in SQLite when no default is defined

### [2026-12-22] Missing `cors` package at runtime
- **Symptom:** `npm run dev` fails with `Cannot find module 'cors'`
- **Cause:** `cors` and `@types/cors` were in root `package.json` but not in `server/package.json`
- **Fix:** Added `cors` and `@types/cors` to `server/package.json` dependencies
- **Prevention:** Keep runtime dependencies in the workspace that uses them

---

## Open Issues

1. **Simulator not implemented** — Ball-by-ball generator (1 ball / 3 s, looping with cycle counter) is Phase 3 work
2. **Frontend (`web/`) not scaffolded** — Next.js app will be created in Phase 2
3. **Predictions API not implemented** — POST /predictions, scoring job, leaderboard updates are Phase 5
4. **Chat not implemented** — REST + WS chat with rate limit & moderation is Phase 6
5. **AI commentary / "Ask the match" not implemented** — Phase 7
6. **No tests yet** — Unit/integration tests to be added per phase
7. **Production deployment not configured** — Railway/Fly.io setup after Phase 1 deploy

---

## Where Things Live

- **Requirements:** `PROBLEM.md` (repo root)
- **Architectural decisions:** `docs/decisions.md`
- **This log:** `docs/PROJECT_LOG.md`
- **Shared types:** `shared/src/index.ts`
- **Server entry:** `server/src/index.ts`
- **Database schema:** `server/src/db/schema.ts`
- **Migrations:** `server/src/db/migrations/`
- **Seed script:** `server/src/db/seed.ts`
- **REST routes:** `server/src/routes/`
- **WebSocket handler:** `server/src/ws/handler.ts`
- **Environment template:** `.env.example`
- **Live URL:** (not deployed yet — will update after Phase 1 deploy)