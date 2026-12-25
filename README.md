# KrikBuzz Live

Real-time cricket match centre with live scoreboard, ball-by-ball feed, predictions, leaderboard, fan chat, and AI features.

## Stack

- **Monorepo**: npm workspaces
- **web/** — Next.js (React) frontend
- **server/** — Express + WebSocket (ws) backend
- **shared/** — Shared TypeScript types (`@krikbuzz/shared`)
- **Database**: SQLite via libSQL (Drizzle ORM)
- **Auth**: JWT (access tokens), bcrypt password hashing
- **Roles**: `fan`, `admin`

## Phases

1. Setup and schema ✅
2. Auth
3. Simulator and scoreboard
4. Realtime
5. Predictions
6. Chat
7. AI
8. Final cleanup

---

## Getting Started

### Prerequisites

- Node.js 20+
- npm 9+

### Environment

Copy `.env.example` to `.env` and fill in values:

```bash
cp .env.example .env
```

Required variables:
| Variable | Description |
|----------|-------------|
| `NODE_ENV` | `development` or `production` |
| `PORT` | Server port (default: 3000) |
| `DATABASE_URL` | libSQL/SQLite connection (e.g., `file:./dev.db`) |
| `JWT_SECRET` | Signing secret (min 32 chars in production) |
| `SEED_ADMIN_PASSWORD` | Password for seeded admin account |
| `LLM_BASE_URL` | OpenAI-compatible base URL |
| `LLM_API_KEY` | API key for LLM provider |
| `LLM_MODEL` | Model name to use |
| `BALL_INTERVAL_MS` | Milliseconds between balls (default: 2500) |
| `SIM_MAX_PAUSE_MS` | Max pause before auto-resume (default: 60000) |

### Install

```bash
npm install
```

### Database

```bash
cd server
npm run db:generate   # generate migration after schema changes
npm run db:migrate    # apply migration
npm run db:seed       # create demo match + admin user
```

### Run Development Server

```bash
cd server
npm run dev
```

Server starts at `http://localhost:3000` with WebSocket at `ws://localhost:3000/ws`.

### Verify

```bash
curl http://localhost:3000/api/health
# {"status":"ok"}

curl http://localhost:3000/api/matches
# [{"id":"demo","name":"Demo Match","status":"live",...}]
```

### Login (seeded admin)

```
Email:    admin@krikbuzz.dev
Password: admin123  (or your SEED_ADMIN_PASSWORD)
```

```bash
curl -X POST http://localhost:3000/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"admin@krikbuzz.dev","password":"admin123"}'
```

---

## Project Structure

```
KrikBuzz/
├── web/                 # Next.js frontend (Phase 2+)
├── server/              # Express + WS backend
│   ├── src/
│   │   ├── db/          # Drizzle schema, migrations, seed
│   │   ├── routes/      # REST endpoints
│   │   ├── ws/          # WebSocket handler
│   │   ├── middleware/  # Auth middleware
│   │   └── utils/       # Env validation
│   └── drizzle.config.ts
├── shared/              # @krikbuzz/shared types package
├── docs/
│   ├── decisions.md     # Architectural decisions
│   └── PROJECT_LOG.md   # Handoff log (status, errors, fixes)
├── .env.example
├── CLAUDE.md            # AI instructions
└── AGENTS.md            # Agent instructions
```

---

## Key API Endpoints

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/health` | Health check |
| GET | `/api/matches` | List all matches |
| GET | `/api/matches/:id` | Match detail + scoreboard |
| GET | `/api/matches/:id/balls?since=X` | Balls after sequence X |
| GET | `/api/matches/:id/leaderboard` | Prediction leaderboard |
| POST | `/api/auth/signup` | Register fan |
| POST | `/api/auth/login` | Login → JWT |
| WS | `/ws?matchId=X&since=Y` | Real-time ball feed + replay |

---

## Documentation

- **Requirements**: `PROBLEM.md`
- **Architectural Decisions**: `docs/decisions.md`
- **Project Log**: `docs/PROJECT_LOG.md` (run commands, phase history, errors/fixes)

---