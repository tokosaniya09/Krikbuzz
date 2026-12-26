# KrikBuzz — Errors Faced & Fixes Applied

A running log of bugs, errors, and their resolutions across phases. Updated through Phase 4 (Realtime broadcast adapter refactor).

---

## Simulator & Scheduler

### 1. Cycle Numbering Off-by-One (Double Increment)
**Symptom**: Cycle jumped from 1 → 3 → 5 → 7 instead of 1 → 2 → 3 → 4. First match completion produced cycle 2.
**Root Cause**: `applyBall` set `nextCycle = state.cycle + 1` at innings-2 end AND `startNextCycle` did `cycle: state.cycle + 1` — double increment.
**Fix**: Removed cycle increment from `applyBall`; `startNextCycle` is sole incrementer.
**Files**: `shared/src/simulator.ts`, `server/src/simulator/scheduler.ts`
**Commit**: `1425bef`

### 2. `ball_in_over` CHECK Constraint Mismatch
**Symptom**: New rows violated `balls_ball_in_over_check` — extras have `ball_in_over = 0`.
**Root Cause**: `schema.ts` CHECK was 1-6, but DB and logic use 0-6 (0 for extras).
**Fix**: Migration `0001_ball_in_over_zero_to_six.sql` — `ALTER TABLE balls DROP CONSTRAINT balls_ball_in_over_check; ADD CHECK (ball_in_over >= 0 AND ball_in_over <= 6)`.
**Files**: `server/src/db/schema.ts`, `server/src/db/migrations/0001_ball_in_over_zero_to_six.sql`
**Known Issue**: Test DB may not have migration applied — stderr shows constraint violation but tests still pass via transaction retries.

### 3. `wicket_type` Enum Mismatch
**Symptom**: Shared types did not include `obstructing` wicket type present in DB.
**Root Cause**: DB enum had `obstructing` but `WICKET_TYPES` in shared types did not.
**Fix**: Added `obstructing` to shared `WICKET_TYPES`.
**Files**: `shared/src/simulator.ts`

### 4. Simulator Import Missing (`scoreOverPredictions`)
**Symptom**: `scheduler.ts` imported `scoreOverPredictions` from `@krikbuzz/shared` which was not exported.
**Root Cause**: Function existed but wasn't in `shared/src/index.ts` exports.
**Fix**: Added `scoreOverPredictions` to shared exports.
**Files**: `shared/src/index.ts`

### 5. DB Column Mapping — camelCase vs snake_case
**Symptom**: `transactionBall` used camelCase (`extraType`) but schema uses snake_case (`extra_type`).
**Root Cause**: Mismatch between ORM mapping and DB column names.
**Fix**: Changed all column references in `transactionBall` to snake_case.
**Files**: `server/src/simulator/scheduler.ts`

### 6. First-Tick Delay
**Symptom**: `start()` scheduled first tick after 2500ms via `scheduleNext()` default; tests waited only 800ms → 0 balls generated.
**Root Cause**: Default delay was `BALL_INTERVAL_MS` (2500ms) instead of immediate.
**Fix**: `start()` calls `scheduleNext(0)` so first tick fires immediately.
**Files**: `server/src/simulator/scheduler.ts`

### 7. `scheduleNext` Ignored Explicit Delay Param
**Symptom**: `delayMs` parameter was never used — always computed drift-corrected delay regardless.
**Root Cause**: Parameter accepted but not consulted in delay calculation.
**Fix**: Explicit delays (0 immediate, 1000 backoff) now bypass drift correction.
**Files**: `server/src/simulator/scheduler.ts`

### 8. Throwing Listener Kills Simulator Loop
**Symptom**: `simulatorEvents.emit()` calls crashed the tick loop when a listener threw.
**Root Cause**: `emit()` propagates listener exceptions to caller.
**Fix**: Added `safeEmit()` wrapper that swallows per-listener errors; all emit sites use `safeEmit`.
**Files**: `server/src/simulator/scheduler.ts`

### 9. `applyBall` Cycle Increment Bug
**Symptom**: `deriveState` incremented cycle on innings-2 end, then `startNextCycle` incremented again.
**Root Cause**: Two code paths both incremented cycle.
**Fix**: Removed increment from `applyBall`; `startNextCycle` is sole incrementer.
**Files**: `shared/src/simulator.ts`

### 10. `deriveState` `ball_in_over` Increment Bug
**Symptom**: Last ball's stored `ball_in_over` was incremented incorrectly in derived state.
**Root Cause**: `deriveState` added +1 to `ball_in_over` instead of using stored value.
**Fix**: Use stored `ball_in_over` as-is.
**Files**: `shared/src/simulator.ts`

### 11. `DELIVERY_ODDS` Summed to 1.13
**Symptom**: Probability odds exceeded 1.0, causing invalid ball generation.
**Root Cause**: Odds were hardcoded without summing to 1.0.
**Fix**: Derived normal odds from `NORMAL_TOTAL = 1 - extras` (0.87).
**Files**: `shared/src/simulator.ts`

---

## Auth & Routes

### 12. Test Isolation — Duplicate User Emails
**Symptom**: `auth.test.ts` and `simulate.test.ts` both create users at `test@example.com` and `admin@example.com`. When run together, `beforeEach` cleanup doesn't fully clear users → "duplicate key value violates unique constraint users_email_unique".
**Root Cause**: Shared test user emails across test files; insufficient cleanup between files.
**Fix**: Not yet fixed — user said ignore. Options: truncate all test tables in `beforeAll`/`beforeEach`, or use unique emails per run.
**Files**: `server/src/routes/auth.test.ts`, `server/src/routes/simulate.test.ts`
**Impact**: 10 test failures (9 in auth, 1 in simulate). 47 tests pass. Not caused by broadcast refactor.

### 13. Production Env Validation
**Symptom**: Server could start with default/hard-coded JWT secret or admin password.
**Root Cause**: Missing environment validation on startup.
**Fix**: Production refuses to start without `JWT_SECRET` (min 32 chars) and `SEED_ADMIN_PASSWORD`; no defaults.
**Files**: `server/src/index.ts`, `server/src/middleware/auth.ts`

---

## Database & Schema

### 14. `ball_in_over` CHECK Constraint (DB Side)
**Symptom**: `new row for relation balls violates check constraint balls_ball_in_over_check` with `ball_in_over = 0`.
**Root Cause**: Test DB migration `0001_ball_in_over_zero_to_six.sql` may not be applied.
**Fix**: Apply migration to test DB.
**Files**: `server/src/db/migrations/0001_ball_in_over_zero_to_six.sql`
**Status**: Migration exists; application to test DB pending.

---

## WebSocket & Broadcast

### 15. Broadcast Adapter Refactor (Phase 4)
**Symptom**: Raw `Map<string, Set<WebSocket>>` in `handler.ts` — not swappable for Redis scaling.
**Root Cause**: Tight coupling to in-memory storage; no interface for horizontal scaling.
**Fix**: Created `BroadcastAdapter` interface + `InMemoryBroadcastAdapter` singleton in `server/src/ws/broadcast.ts`. Refactored `handler.ts` to use `broadcastAdapter.publish/addClient/removeClient/getClientCount`.
**Files**: `server/src/ws/broadcast.ts` (new), `server/src/ws/handler.ts`
**Status**: Complete; build green.

### 16. `sendMissedBalls` N+1 Query Pattern
**Symptom**: Reconnect replay queries DB per ball (N queries for N missed balls).
**Root Cause**: Loop over missed balls with individual `SELECT * FROM balls WHERE seq <= X` per ball.
**Fix**: Pending (Phase 4 task 1) — single batched query `SELECT * FROM balls WHERE match_id = ? AND seq > lastKnownSeq AND seq <= firstMissedSeq ORDER BY seq`.
**Files**: `server/src/ws/handler.ts`

### 17. No Heartbeat / Keepalive
**Symptom**: Dead connections not detected; stale clients remain in broadcast group.
**Root Cause**: No ping/pong or keepalive mechanism.
**Fix**: Pending (Phase 4 task 2) — native `ws.ping()` every 30s with `pong` handler, or app-level ping message.
**Files**: `server/src/ws/handler.ts`

### 18. No Backpressure / Slow-Client Shedding
**Symptom**: One slow client blocks broadcast to all others (sync WS send per-client).
**Root Cause**: No ack timer or client shedding.
**Fix**: Pending (Phase 4 task 3) — per-client 5s ack timer; call `broadcastAdapter.removeClient` on expiry.
**Files**: `server/src/ws/handler.ts`, `server/src/ws/broadcast.ts`

### 19. No RedisBroadcastAdapter for Horizontal Scaling
**Symptom**: Single-instance only; won't scale to multiple servers for 10k+ users.
**Root Cause**: Only `InMemoryBroadcastAdapter` implemented.
**Fix**: Pending (Phase 4 task 4) — implement `BroadcastAdapter` interface using ioredis pub/sub on `match:{id}:balls` channel.
**Files**: `server/src/ws/broadcast.ts` (interface exists), new `redis-broadcast-adapter.ts` needed

---

## Build & Tooling

### 20. npm test Exit Code 1 (Web Workspace)
**Symptom**: `npm run test --workspace=web` failed with no "test" script.
**Root Cause**: Web workspace has no test script defined.
**Fix**: Not a real error — only run `--workspace=server`. Web tests not yet configured.
**Files**: `web/package.json`

### 21. Static Registry on Simulator Class
**Symptom**: Multiple simulator instances could run for same match; no lookup mechanism.
**Root Cause**: No static registry for simulator instances.
**Fix**: Added `#simulators` Map with static `getSimulator()`, `register()`, `unregister()`, `stopAll()`, `isRunning()`.
**Files**: `server/src/simulator/scheduler.ts`

### 22. Admin Simulate Endpoint (Phase 3d)
**Symptom**: No admin endpoint to start/stop/reset simulator.
**Root Cause**: Missing route.
**Fix**: `POST /api/matches/:id/simulate` with authMiddleware + requireAdmin. Supports start/stop/reset. Returns state. 14 tests.
**Files**: `server/src/routes/simulate.route.ts`, `server/src/routes/simulate.test.ts`
**Commit**: `56bc1c1`

---

## Summary Table

| # | Error | Phase | Status |
|---|-------|-------|--------|
| 1 | Cycle double-increment | 3 | ✅ Fixed |
| 2 | ball_in_over CHECK 1-6 | 3 | ✅ Fixed (migration) |
| 3 | wicket_type enum mismatch | 3 | ✅ Fixed |
| 4 | Missing scoreOverPredictions export | 3 | ✅ Fixed |
| 5 | camelCase DB columns | 3 | ✅ Fixed |
| 6 | First-tick 2500ms delay | 3 | ✅ Fixed |
| 7 | scheduleNext ignored delay param | 3 | ✅ Fixed |
| 8 | Throwing listener kills loop | 3 | ✅ Fixed |
| 9 | applyBall cycle increment | 3 | ✅ Fixed |
| 10 | deriveState ball_in_over increment | 3 | ✅ Fixed |
| 11 | DELIVERY_ODDS summed 1.13 | 3 | ✅ Fixed |
| 12 | Test isolation duplicate emails | 3 | ⏳ Ignored |
| 13 | Prod env validation | 3 | ✅ Fixed |
| 14 | Test DB migration not applied | 3 | ⏳ Pending |
| 15 | Broadcast adapter refactor | 4 | ✅ Complete |
| 16 | sendMissedBalls N+1 | 4 | ⏳ Pending |
| 17 | No heartbeat | 4 | ⏳ Pending |
| 18 | No backpressure | 4 | ⏳ Pending |
| 19 | No RedisBroadcastAdapter | 4 | ⏳ Pending |
| 20 | Web test script missing | 3 | ℹ️ Not applicable |
| 21 | Static simulator registry | 3d | ✅ Fixed |
| 22 | Admin simulate endpoint | 3d | ✅ Fixed |