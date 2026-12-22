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
- `DATABASE_URL` — PostgreSQL connection string (e.g., `postgresql://krikbuzz:krikbuzz@localhost:5432/krikbuzz`)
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
- Drizzle schema (`server/src/db/schema.ts`) — 6 tables with constraints & indexes (PostgreSQL)
- Migration `0000_normal_captain_flint.sql` generated and applied to PostgreSQL
- Seed script creates demo match (`id="demo"`, status `live`) and admin user (`admin@krikbuzz.dev`)
- REST API (Express):
  - `GET /api/health`
  - `GET /api/matches`, `/:id`, `/:id/balls?since`, `/:id/leaderboard`
  - `POST /api/auth/signup`, `/api/auth/login` (bcrypt + JWT)
- WebSocket server (`/ws?matchId=demo&since=X`) with replay and over-state push
- `.env.example`, `.gitignore`
- **Tests**: Health endpoint test, schema unique constraint test, env validation test (production startup checks)

**Key files:**
- `docs/decisions.md` — 10 architectural decisions
- `shared/src/index.ts` — shared types
- `server/src/db/schema.ts` — Drizzle schema (pgTable, CHECK constraints, indexes)
- `server/src/db/seed.ts` — seed script
- `server/src/routes/health.ts`, `auth.ts`, `matches.ts` — REST handlers
- `server/src/ws/handler.ts` — WebSocket logic
- `server/src/index.ts` — Express + WS entry point (ESM, no auto-listen on import)
- `server/src/utils/env.ts` — Environment validation with production checks

**Verified:**
- `npm install` → all workspaces install
- `npm run build` → server (tsc) and web (next build) compile successfully
- `docker-compose up -d` → PostgreSQL container starts
- `npm run db:migrate` → migration applied to fresh database
- `npm run db:seed` → demo match + admin created
- `npm test` → all 6 tests pass (health, schema constraint, env validation)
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

### [2026-12-22] Phase 1 Review Fixes (PostgreSQL Migration & ESM)
- **Issues found:** PostgreSQL not used, web/ empty, missing CHECK constraints in migration, unverified builds, no tests, env validation incomplete, leaderboard query incomplete, auth/matches/WS code in wrong phase
- **Fixes applied:**
  1. **Migrated to PostgreSQL**: Switched from libSQL/SQLite to `pg` driver; rewrote `schema.ts` with `pgTable`, CHECK constraints, proper indexes
  2. **Generated migration with CHECK constraints**: runs (0-6), ball_in_over (1-6), innings (1,2), extra_runs (≥0), role (fan,admin)
  3. **Fixed migration index typo**: `chat_messages_match_created_idx` was UNIQUE in migration but normal index in schema — made them agree (normal index)
  4. **Converted server to ESM**: Added `"type": "module"` to `server/package.json`; updated all imports with `.js` extensions; fixed `import.meta.url` check to use `import.meta.url === \`file://\${process.argv[1]}\``
  5. **Created minimal Next.js starter in `web/`**: `package.json`, `tsconfig.json`, `next.config.js`, `src/app/layout.tsx`, `globals.css`, `page.tsx` — builds successfully
  6. **Added tests**: Health endpoint test, schema unique constraint test, env validation test (4 tests for production startup checks)
  7. **Fixed env validation**: In production, missing JWT_SECRET or SEED_ADMIN_PASSWORD (or default values) stops startup
  8. **Updated `.env.example` and `.env`**: Credentials match docker-compose (`krikbuzz:krikbuzz@localhost:5432/krikbuzz`)
  9. **Fixed `DATABASE_URL` default** in `env.ts` to match docker-compose
  10. **Ran migration on fresh database and seed**: Verified end-to-end
- **How to keep schema.ts and SQL in sync**: Schema is the source of truth. Always run `npm run db:generate` after schema changes — Drizzle generates the SQL migration from the TypeScript schema. Never hand-edit migrations; regenerate instead.

---

## Open Issues

1. **Simulator not implemented** — Ball-by-ball generator (1 ball / 3 s, looping with cycle counter) is Phase 3 work
2. **Frontend (`web/`)** — Minimal starter created; full UI for scoreboard, predictions, chat, leaderboard is Phase 2+
3. **Predictions API not implemented** — POST /predictions, scoring job, leaderboard updates are Phase 5
4. **Chat not implemented** — REST + WS chat with rate limit & moderation is Phase 6
5. **AI commentary / "Ask the match" not implemented** — Phase 7
6. **Production deployment not configured** — Railway/Fly.io setup after Phase 1 deploy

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