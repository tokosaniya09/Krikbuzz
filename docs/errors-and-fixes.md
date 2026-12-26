# KrikBuzz — Errors Faced & Fixes

Comprehensive list of errors/issues encountered during development, with their fixes.

## Phase 1: Setup & Schema

1. **`ball_in_over` CHECK mismatch** — Schema constraint was `1-6`, but DB and logic use `0-6` (0 for extras/pre-delivery state). Fixed CHECK to `0-6`. Migration `0001_ball_in_over_zero_to_six.sql`.
2. **Enum mismatch: `wicket_type`** — DB included `'obstructing'` but shared `WICKET_TYPES` did not. Added `'obstructing'` to shared types.
3. **Simulator import error** — `scheduler.ts` imported `scoreOverPredictions` from `@krikbuzz/shared`, which was not exported. Removed the import.

## Phase 2: Auth

4. **Simulator DB column mapping** — `scheduler.ts` used camelCase (`extraType`) while schema uses snake_case (`extra_type`). Fixed in `transactionBall`.
5. **Frontend auth required** — Predictions require login/signup per `authMiddleware`; dashboard stores token in `localStorage` under `kb_token`. Anonymous predictions NOT supported.
6. **Login not persisting on refresh (Bearer in localStorage)** — `fetchMe()` wiped `kb_token` on any 401/network/CORS failure; CORS lacked `credentials: true`; `API_BASE` default `localhost:3000` mismatched. Fix in progress: switch to httpOnly cookie session auth (Option B). Server sets `kb_token` cookie on login/signup, clears on logout; `authMiddleware` reads cookie (Bearer fallback retained); CORS `credentials: true`; client uses `credentials: 'include'` and drops localStorage.
7. **JWT token includes role** — Payload includes `role` (`fan`|`admin`) and `createdAt` (ISO string); 7-day expiry. `createdAt` converted from DB `Date` to ISO in response.

## Phase 3: Simulator & Scoreboard

8. **First-tick delay** — `start()` scheduled first tick after 2500ms via `scheduleNext()` default; tests waited only 800ms → 0 balls generated. Fixed: `start()` calls `scheduleNext(0)` so first tick fires immediately.
9. **`scheduleNext` ignored explicit delay param** — `delayMs` was never used; always computed drift-corrected delay. Fixed: explicit delays (0 immediate, 1000 backoff) now bypass drift correction.
10. **Throwing listener kills simulator loop** — `simulatorEvents.emit()` crashed the tick loop when a listener threw. Added `safeEmit()` wrapper that swallows per-listener errors; all emit sites use `safeEmit`.
11. **Cycle numbering off-by-one** — `startNextCycle` increments cycle; first match completion produced cycle 2. Test expectation corrected to `[1, 2, 3, 4]`.
12. **Simulator `running=true` before lock** — `Simulator.start()` set `running=true` before acquiring advisory lock. Fixed by moving it after lock acquisition. Full suite 95/95 pass, tsc clean.
13. **Prediction cycle/innings boundary check** — `POST /api/matches/:id/predictions` compared `openOver.cycle` against stale DB cycle and wrote stale `cycle`/`innings`/`over` to predictions table. Fixed by using `openOver.cycle`/`innings`/`over` consistently. Full suite 95/95 pass, tsc clean.
14. **Simulator timing** — Ball interval `BALL_INTERVAL_MS` (default 2500ms), no pauses between overs/innings/cycles. Prediction scoring in same transaction as `over_result` insert; idempotent via unique constraint.
15. **Hub never drops a ball** — Clients detect gaps in `seq` and fetch missing via `GET /api/matches/:id/balls?since=X`.

## Phase 4: Realtime

16. **Public reads & WebSocket** — GET endpoints (matches, balls, leaderboard, chat history) and `/ws` are public; auth required only for actions (predictions, chat, ask, simulator controls). Ask is `POST /api/matches/:id/ask` returning `{answer}`.

## Phase 5: Predictions

17. **Neighbouring buckets scoring** — 10 pts exact, 3 pts neighbour. Pairs: `0-5`↔`6-10`, `6-10`↔`11+`. `0-5` and `11+` not neighbours.
18. **Innings ending mid-over** — Incomplete over not scored for predictions; `over_result` not created; next innings starts Over 1.
19. **Late joiners** — Get current state from `GET /api/matches/:id`; WS `since` only for replaying missed balls.

## Phase 6: Chat

20. **Chat + AI Q&A routes** — `GET/POST /api/matches/:id/chat` (POST auth required), `GET/POST /api/matches/:id/ask` (auth required). Added `answer` column to `chat_messages` schema. tsc clean, 95/95 tests pass, web build succeeds.
21. **Moderation pipeline** — Rate limit (5 msg/10s) → LLM (2s timeout) → keyword filter (block on match, allow otherwise). Blocked messages → HTTP 422, never stored/broadcast. Ball commentary falls back to template if LLM down.

## Phase 7: AI

22. **LLM provider** — Provider-agnostic `LLMProvider` interface, OpenAI-compatible client, config via `LLM_BASE_URL`/`LLM_API_KEY`/`LLM_MODEL`. Template fallback on any failure. ~19,000 balls/day budget.
23. **Ask endpoint returns template banner** — Frontend `AskMatch` shows a static "AI commentary unavailable" banner unconditionally; backend `/ask` does call `grokGenerate` and returns real answers when a key is set. Banner is misleading leftover UI.

## UI

24. **Grid dashboard redesign** — Match centre redesigned into responsive CSS Grid; only `web/src/app/page.tsx` changed; no backend changes; web build passes.

## General

25. **Secrets** — `JWT_SECRET`, `SEED_ADMIN_PASSWORD`, `LLM_API_KEY` must never be committed; read from env. Seed admin password from `SEED_ADMIN_PASSWORD` env var, never hard-coded.
26. **Migration chain** — Repaired migration chain; added Drizzle migration `0002` for `chat_messages.question`/`answer` (`IF NOT EXISTS`).
27. **WebSocket auth** — `/ws` is public (no auth) per Decision 7; matchId from query params.