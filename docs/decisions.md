# Krikbuzz Live — Architectural Decisions & Specifications

This document records the core architectural decisions, business rules, and design choices for Krikbuzz Live, along with their rationale.

## 1. Prediction Lock Rule
- **Decision:** Predictions for over N+1 open when over N starts (the innings' first ball opens over 1) and lock strictly at over N+1's first ball. The simulator inserts an 8–10 second pause between overs. At the start of each innings (including the first innings of a new cycle), the Over 1 prediction window opens during the innings break and locks at Over 1's first ball.
- **Reason:** Gives fans a clear, time-boxed window to predict the upcoming over before it starts; enforced on the server to prevent any late submissions after the over begins.

## 2. Neighbouring Buckets ("3 for the next one")
- **Decision:** Scoring awards **10 points** for an exact bucket match and **3 points** for a neighbouring bucket. Neighbour pairs are: `0-5` ↔ `6-10`, and `6-10` ↔ `11+`. `0-5` and `11+` are **not** neighbours.
- **Reason:** A simple, deterministic rule that rewards a prediction only one bucket away from the actual result, without rewarding guesses that are two buckets away.

## 3. Match Looping & Cycle
- **Decision:** The demo match uses a single `cycle` counter (integer, starts at 1, increments on each loop). Sequence numbers (`seq`) are global and monotonically increasing per match across all cycles. The scoreboard is computed per `(cycle, innings)`.
- **Reason:** Clean separation of scoring and predictions across demo loops; `seq` uniqueness for replay is preserved; predictions remain unique per `(user, match, cycle, innings, over)`.

## 4. Scoring an Over Only Once
- **Decision:** When the last ball of an over is inserted, the same transaction inserts an `over_result` row with a unique constraint on `(match_id, cycle, innings, over)`. This row stores the actual runs scored and the **actual bucket**; scoring logic runs in that transaction to award points to fans. If the row already exists, scoring is skipped.
- **Reason:** Database-level uniqueness guarantees exactly-once scoring even under concurrent workers or retries.

## 5. Single Simulator Instance
- **Decision:** The simulator acquires a PostgreSQL advisory lock by hashing a fixed name (e.g., `'krikbuzz-simulator-demo'`) to a 64-bit integer and calling `pg_try_advisory_lock` on a **dedicated, long-lived connection**. The lock holder runs the ball loop; other instances poll (retry every few seconds) instead of exiting. On startup, the simulator resumes from the maximum `seq` in the `balls` table for the demo match.
- **Reason:** Simple, zero-infrastructure leader election that survives restarts and ensures exactly one active simulator without thundering-herd exits.

## 6. First Admin Creation
- **Decision:** A database seed script (`npm run db:seed`) creates the initial admin user. The admin's password is read from an environment variable (`SEED_ADMIN_PASSWORD`), never hard-coded or committed.
- **Reason:** Secure bootstrapping without exposing an unprotected escalation endpoint; password rotates via env var.

## 7. Public Reads and WebSocket
- **Decision:** GET endpoints for matches, balls, leaderboard, and chat history, and the WebSocket connection (`/ws`), are publicly accessible without authentication. Authentication (`Bearer token`) is required only for actions: predictions, chat messages, ask, and simulator controls.
- **Decision on Ask:** `POST /api/matches/:id/ask` is an HTTP POST endpoint returning `{ "answer": "..." }`.
- **Reason:** Frictionless fan experience for viewing; auth only where users write data.

## 8. Moderation Pipeline
- **Decision:** Chat messages are rate-limited first (5 messages / 10 seconds). Then passed to the LLM moderator with a **2-second timeout**. If the LLM times out, errors, or is unavailable, a keyword filter runs (block on match, allow otherwise). **Blocked messages receive HTTP 422 and are never stored or broadcast.** If the LLM is down entirely, ball commentary falls back to a deterministic template line generated from the ball data.
- **Reason:** Ensures latency bounds and availability for chat moderation; provides a safe default for commentary when the LLM is unreachable. No "pending" state—decisions are synchronous.

## 9. Innings Ending Mid-Over
- **Decision:** If an innings ends (all out or target reached) mid-over, the incomplete over is **not scored for predictions**. The `over_result` row is not created for that over. The next innings begins with Over 1; predictions for Over 1 of the new innings open during the innings break and lock at Over 1's first ball.
- **Reason:** Predictions are for full overs; a truncated over has no meaningful bucket. This avoids partial or unfair scoring.

## 10. Late Joiners
- **Decision:** Late joiners (new WebSocket connections or page loads) get current state — scoreboard, open over for predictions, and match info — from `GET /api/matches/:id`. The WebSocket `since` parameter is used only for replaying missed balls after reconnect.
- **Reason:** Keeps WebSocket connection simple (ball stream only); initial state loaded via standard REST.

## 11. Redis Pub/Sub Broadcast
- **Decision:** WebSocket messages are broadcast using Redis Pub/Sub when `REDIS_URL` is set, with an in-memory fallback. Each message payload includes an `instanceId` to allow publishers to self-echo, which subscribers use to ignore their own broadcasts.
- **Reason:** Enables horizontal scaling across multiple server instances (e.g., in a containerized environment) while maintaining a simple, zero-configuration local dev experience using the in-memory fallback.

### A. Drizzle Schema (Tables)

| Table | Key Columns | Constraints / Indexes |
| :--- | :--- | :--- |
| **users** | `id` (PK, uuid), `email` (unique), `password_hash`, `name`, `role` (`fan` \| `admin`), `created_at` | `email` unique; `role` check |
| **matches** | `id` (PK, text e.g. `'demo'`), `name`, `status`, `created_at` | PK on `id` |
| **balls** | `id` (PK, uuid), `match_id` (FK), `seq` (int, **global, monotonic, assigned by simulator as last+1**), `cycle` (int), `innings` (1 \| 2), `over` (int), `ball_in_over` (1–6, **number of legal balls bowled so far in this over**; wides/noballs do NOT increment this), `batter`, `bowler`, `runs` (0–6, runs off the bat), `extra_type` (`'none'` \| `'wide'` \| `'noball'` \| `'bye'` \| `'legbye'`), `extra_runs` (int, default 0), `is_legal` (boolean, true for legal deliveries), `is_wicket`, `wicket_type`, `commentary` (text, **nullable**), `created_at` | **Unique** `(match_id, seq)`; index `(match_id, cycle, innings, over, ball_in_over)` |
| **predictions** | `id` (PK, uuid), `user_id` (FK), `match_id` (FK), `cycle` (int), `innings` (1 \| 2), `over` (int), `bucket` (`'0-5'` \| `'6-10'` \| `'11+'`), `points` (int, **nullable** until scored), `scored_at` (timestamp, nullable), `created_at` | **Unique** `(user_id, match_id, cycle, innings, over)`; **Index** `(match_id, user_id)`; FK to users, matches |
| **over_results** | `id` (PK, uuid), `match_id` (FK), `cycle` (int), `innings` (1 \| 2), `over` (int), `actual_runs` (int), `actual_bucket`, `scored_at` | **Unique** `(match_id, cycle, innings, over)` — enforces score-once; FK to matches |
| **chat_messages** | `id` (PK, uuid), `match_id` (FK), `user_id` (FK), `text`, `created_at` | Index `(match_id, created_at)`; FK to matches, users |
| *(no leaderboard table)* | — | — |
| *(no seed_admin table)* | — | — |

**Notes on `balls` columns:**
- `ball_in_over` is the **number of legal balls bowled so far in the over** (1–6). Wides and noballs do **not** increment it; they keep the same `ball_in_over` as the previous legal ball.
- `seq` is the global ordering key (assigned by simulator as `max(seq) + 1`), not a DB sequence.
- An over ends when `ball_in_over` reaches 6 (i.e., 6 legal balls bowled).
- A delivery's **total runs** = `runs` + `extra_runs`. The over's bucket for scoring uses the **sum of total runs** across all 6 legal balls plus any extras in the over.
- `extra_type` classifies the extra; `extra_runs` is the run value (1 for wide/noball, bye/legbye runs as scored).
- `is_legal` = true for normal balls, false for wides/noballs.
- `commentary` is nullable; it is filled asynchronously after the ball is committed and broadcast.
- The ball is broadcast on WebSocket only after the transaction commits.

### B. WebSocket Message Types (JSON)

| Type | Direction | Payload | Notes |
| :--- | :--- | :--- | :--- |
| **ball** | Server → Client | `{ type: 'ball', seq: number, cycle: number, innings: 1\|2, over: number, ball_in_over: number, batter: string, bowler: string, runs: number, extra_type: string, extra_runs: number, is_legal: boolean, is_wicket: boolean, wicket_type?: string, scoreboard: Scoreboard }` | Broadcast every delivery **after commit**; `seq` strictly increasing; **no commentary** |
| **commentary** | Server → Client | `{ type: 'commentary', seq: number, text: string }` | Sent separately once LLM generates (or template fallback); matches ball by `seq` |
| **over_start** | Server → Client | `{ type: 'over_start', cycle: number, innings: 1\|2, over: number, open_for_predictions: number }` | `open_for_predictions` is the over number fans may now predict (i.e., the upcoming over). Reject predictions for any other over. |
| **over_end** | Server → Client | `{ type: 'over_end', cycle: number, innings: 1\|2, over: number, actual_bucket: string, runs: number }` | Sent after last ball; carries the over result only. |
| **chat** | Server → Client | `{ type: 'chat', id: string, user_id: string, user_name: string, text: string, created_at: string }` | Approved messages only (blocked = 422, never broadcast) |
| **leaderboard_update** | Server → Client | `{ type: 'leaderboard_update', entries: [{ user_id, name, points }] }` | Sent after over scoring; points = sum of `predictions.points` per user (all-time for the match) |
| **error** | Server → Client | `{ type: 'error', code: string, message: string }` | Reconnect hints, rate limit, etc. |
| **ping / pong** | Both | `{ type: 'ping' }` / `{ type: 'pong' }` | Keep-alive |

Client → Server on connect: query params `matchId=<id>&since=<seq>` (optional `since` for replay).

**Scoreboard fields** (included in every `ball` message):
```json
{
  "runs": number,
  "wickets": number,
  "overs": "X.Y",  // e.g., "12.3" = 12 overs 3 legal balls
  "runRate": number,  // runs per over (one decimal)
  "batter": { "name": string, "runs": number, "balls": number },
  "bowler": { "name": string, "overs": number, "runs": number, "wickets": number }
}
```

### C. Migration Steps

1. **Initialize Drizzle config** (`drizzle.config.ts`) pointing to `server/db/schema.ts`.
2. **Generate initial migration:** `npm run db:generate` → creates `server/db/migrations/0000_init.sql`.
3. **Run migration on target database:** `npm run db:migrate` (applies up SQL) — **run as a separate release step**, NOT in the build script.
4. **Run seed:** `npm run db:seed` (creates demo match `id='demo'`, seed admin from `SEED_ADMIN_PASSWORD`).
5. **Verify:** `npm run db:studio` or `psql` to confirm tables, constraints, indexes.

### D. Deployment Steps (Non-Sleeping Hosting — Railway/Fly.io)

1. **Create Railway/Fly.io project** and attach a managed PostgreSQL database.
2. **Set environment variables** in the dashboard:
   - `DATABASE_URL` (from managed Postgres)
   - `JWT_SECRET` (random 32+ byte string)
   - `SEED_ADMIN_PASSWORD` (strong password for seed admin)
   - `LLM_BASE_URL` (e.g., `https://api.groq.com/openai/v1` or `https://api.openai.com/v1`)
   - `LLM_API_KEY` (provider API key)
   - `LLM_MODEL` (e.g., `llama-3.3-70b-versatile` or `gpt-4o-mini`)
   - `NODE_ENV=production`
   - `PORT` (provided by host)
3. **Configure `package.json` scripts** for build & start:
   - `build`: `tsc` (or `next build` for web) — **no migrate here**
   - `migrate`: `drizzle-kit migrate` (run manually or in CI release step)
   - `start`: `node server/dist/index.js` (Express + ws server)
4. **Add `Dockerfile`** (multi-stage: build TS → copy dist → `CMD node server/dist/index.js`) for Fly.io, or use Railway's native Node build.
5. **Deploy:** push to GitHub → connect repo in Railway/Fly.io → auto-deploy on merge to `main`.
6. **Verify live link:** `GET /api/health` returns `{ "status": "ok" }`; WebSocket connects at `/ws?matchId=demo`.

---

## LLM Provider & Commentary Budget

### Provider Interface & Fallback (Decision)
- **Decision:** Put the LLM provider behind a provider-agnostic interface (`LLMProvider`) with a single method `generate(prompt: string): Promise<string>`. Configuration is **only** via environment variables: `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL`. The implementation uses an **OpenAI-compatible client** so any provider supporting the OpenAI chat completions API can be swapped by changing those three env vars — nothing outside the provider adapter may know which provider answered. **Every call has a timeout**; any failure, timeout, or missing key falls back to the **template commentary** (for balls) and the **keyword filter** (for moderation). The model and provider are not decided yet; they are purely configuration.
- **Reason:** Zero lock-in; guaranteed commentary/moderation availability; secrets stay in env; Phase 7 will implement the adapter, not the provider choice.

### Commentary Call Budget
- **Decision:** ~19,000 balls per day (demo match: 1 ball / 3s = 28,800 balls/day theoretical; ~66% active = ~19,000). Balls must stay at **at least one per 3 seconds**. If provider limits are too low, we will **batch commentary for routine balls** (e.g., dots/singles) or **skip commentary on a subset** rather than slowing the ball interval.
- **Reason:** Keeps the live match tempo; stays within provider limits via batching/skipping, not slower balls.

---

## 11. JWT Token Includes Role (Phase 2 Auth)

- **Decision:** The JWT token payload includes `role` (`fan` | `admin`) and `createdAt` (ISO string). Token expiry is **7 days**. The `createdAt` in the payload is an ISO string; the database returns a `Date` object which is converted for the response. This allows the server to validate role on every request without a DB lookup, while still enabling revocation by changing `JWT_SECRET` or adding a blocklist later.
- **Reason:** Stateless auth for horizontal scaling; role in token avoids a users-table join on every protected request. 7-day expiry balances UX (stay logged in) with security (bounded exposure if token leaks). `createdAt` as ISO string in token is portable and self-describing.
- **Note:** The walkthrough mentioned `createdAt` as a field — it is included in the token payload as an ISO string. The database stores it as `created_at` (timestamp) and returns a `Date` object in query results; the auth middleware converts it to ISO for the token.

---

## 12. Simulator Timing & Prediction Scoring (Phase 3)

- **Decision:** Ball interval is `BALL_INTERVAL_MS` (default 2500ms). **No pauses** between overs, innings, or cycles — continuous ball stream. Any gap > 3000ms is logged as a warning.
- **Decision:** Prediction scoring happens in the **same transaction** as the `over_result` insert. If scoring fails, the entire transaction rolls back and is retried (idempotent due to unique constraint on `over_results`).
- **Decision:** Simulator starts **automatically on boot** when it acquires the advisory lock. `/simulate` endpoint: `start` is idempotent (returns 200 if already running). `pause` stops after current ball; simulator auto-resumes after `SIM_MAX_PAUSE_MS` (default 60s) to prevent indefinite pause. `resume` clears the pause flag.
- **Decision:** Hub (event bus) **never silently drops a ball**. Clients detect gaps in `seq` and fetch missing balls via `GET /api/matches/:id/balls?since=X`.
- **Reason:** Continuous timing simplifies the simulator and keeps the match tempo steady. Transactional scoring ensures exactly-once prediction scoring. Auto-start on boot ensures the demo match runs without manual intervention. Gap detection + replay endpoint handles client reconnection robustly.

## 13. Shared Scoreboard Calculation (Phase 3)

- **Decision:** Scoreboard computation is a **pure function** `computeScoreboard(balls: Ball[]): Scoreboard` in `@krikbuzz/shared`. It takes an array of `Ball` objects (chronological, oldest first) and returns the scoreboard. No side effects, no database calls.
- **Usage:** Called from:
  - `GET /api/matches/:id` (REST) — transforms DB rows to `Ball[]` and calls `computeScoreboard`
  - WebSocket handler — for missed balls replay and current state
- **Rules encoded:**
  - Runs = runs off bat + extraRuns (wides, noballs, byes, legbyes all count)
  - Wickets = count `isWicket` as given, including a run-out on a no-ball. The generator must only create valid wickets.
  - Overs = legal balls / 6 (format "X.Y" where Y is 0-5 legal balls in current over)
  - Batter stats: runs off bat only, balls faced = legal balls only
  - Bowler stats: runs conceded (bat + extras), wickets (count isWicket as given), overs = legal balls bowled (integer count), displayed as whole overs plus balls (e.g., 18 legal balls = 3.0, 9 = 1.3)
  - Run rate: runs * 6 / legalBalls, rounded to 1 decimal; 0 when there are no legal balls
- **Reason:** Single source of truth for scoreboard logic; eliminates duplication between REST and WebSocket; testable in isolation with 34 unit tests covering all cricket edge cases (wides, noballs, byes, legbyes, wickets on no-ball including run-out, mid-over innings end, run rate projection, bowler overs display, random sequence validation).

## 14. Seeded Ball Generation & Simulator (Phase 3b)

- **Decision:** Ball generation is seeded and deterministic. `shared/src/rng.ts` provides `SeededRNG` (xorshift32, plus `createRngFromString` for string seeds). `shared/src/simulator.ts` provides `createInitialState`, `deriveState`, and `generateNextBall`. The ball generator uses `DELIVERY_ODDS` (wide 5%, no-ball 2%, bye 3%, leg-bye 3%, normal 87%) and tuned normal-ball distribution (dot 51%, runs 1–6 ~49%) to produce T20-like scores.
- **`generateNextBall` returns only the ball fields, not `seq`/`id`/`created_at`.** The server assigns `seq` from `max(seq) + 1` and persists the row; this keeps shared code free of DB concerns.
- **`deriveState(matchId, balls)` rebuilds MatchState from persisted balls** (used for reconnect/replay and `sim:stats`). It is tolerant of the DB's `ball_in_over` 0–6 convention: a legal ball with `ball_in_over >= 6` moves the next state to the next over, and the next ball starts at `ball_in_over = 0` (before its first ball) rather than 1.
- **Database migration `0001_ball_in_over_zero_to_six.sql`** replaces the `balls.ball_in_over` CHECK from `1-6` to `0-6`. This is required because the generator writes the *pre-delivery* `ball_in_over` (0 for the first ball of an over), while the scoreboard treats `ball_in_over` as the legal-ball count (1-6).
- **Odds tuning:** The simulator script `sim:stats` runs 5 seeds × 40 overs and prints per-seed and aggregate bucket distribution. Target is every bucket (0-5, 6-10, 11+) in 25–45%. Current tuned odds produce ~25.0% / 44.5% / 30.5% (aggregate).
- **Reason:** Deterministic simulation makes tests and debugging reproducible; `sim:stats` gives a quick way to re-tune odds after changing `DELIVERY_ODDS`; the 0–6 migration keeps the schema consistent with the new generator's state model.

---

## Open Decisions & Recommendations

### 1. LLM Provider
- **Recommendation:** Evaluate OpenAI-compatible providers (Groq, OpenAI, Gemini via OpenAI-compat, Together, etc.) in Phase 7. The adapter uses `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL`.
- **Status:** Not decided — purely configuration. Template fallback on any failure.

### 2. Moderation Fallback When LLM is Down
- **Decision (from Section 8):** Rate limit → LLM (2s timeout) → keyword filter (block on match, allow otherwise). Commentary uses template fallback.
- **Recommendation:** Implement keyword list from a maintained open-source profanity dataset; log every fallback for review.

### 3. Hosting Provider
- **Recommendation:** **Railway** (simpler Node + Postgres managed, WebSocket-friendly, no sleep on paid plan) or **Fly.io** (global, Docker-native, persistent volumes).
- **Reason:** Both keep the process alive 24/7; required for live-link evaluation.

---

## .env.example (Phase 1)

```bash
# Database
DATABASE_URL=postgresql://user:pass@localhost:5432/krikbuzz

# Auth
JWT_SECRET=your-32-char-min-random-secret-here
SEED_ADMIN_PASSWORD=strong-admin-password-here

# LLM (Phase 7 — set placeholder now)
LLM_BASE_URL=https://api.example.com/v1
LLM_API_KEY=sk-placeholder
LLM_MODEL=model-name

# App
NODE_ENV=development
PORT=3000
```
## 11. Bearer Token in localStorage for Web Auth
- **Decision:** The web client stores the JWT in `localStorage` under `kb_token` and sends it as `Authorization: Bearer <token>` on all authenticated requests. The server returns `{ token, user }` from login/signup and does not set any cookie. CORS is configured per environment: production allows only `FRONTEND_URL`, development allows `localhost:3000`, `localhost:3001`, and `127.0.0.1:3001`.
- **Reason:** The contract requires the Bearer-token mechanism, and it works reliably across origins where HttpOnly cookies would be blocked by third-party cookie policies. **Trade-off:** tokens in `localStorage` are exposed to XSS; mitigated by never rendering untrusted HTML and by CSP, but accepted as a known risk for this app.
