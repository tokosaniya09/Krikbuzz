# Phase 3c Revised Design: Scheduler + Transaction + Event Bus
## (Fixes incorporated from user review)

---

## 1. Scoreboard missing from the ball broadcast path
**Fix:** Every ball WS message includes `scoreboard = computeScoreboard(cycle, innings)`. After each committed ball transaction, the scheduler calls the pure function `computeScoreboard(cycle, innings)` and includes the result in the `ball` event payload. The handler (`server/src/ws/handler.ts`) then broadcasts this payload unchanged. This ensures every live client always has the current scoreboard without needing a separate API call.

**Why:** decisions.md requires every ball WS message to include scoreboard; without it the contract is incomplete and Phase 4 WS ball messages won't match.

---

## 2. scoreOverPredictions self-contained, no nonexistent helper
**Fix:** `scoreOverPredictions(predictions: {id, bucket}[] , actualBucket: Bucket): {id, points}[]` is defined entirely in `shared/src/simulator.ts`. It uses `getBucketFromRuns` (already there) to derive `actualBucket` from the over's total runs, and applies the 10/3/0 scoring:
- Exact bucket match → 10 points
- Neighbouring bucket → 3 points (neighbours: `0-5` ↔ `6-10`, `6-10` ↔ `11+`); `0-5` and `11+` are **not** neighbours
- Otherwise → 0 points

No reference to `calculatePredictionPoints` — it is self-contained and has its own unit tests in `shared/src/simulator.test.ts`.

**Why:** The design said "reuse calculatePredictionPoints" but that function does not exist. Making it self-contained avoids a missing-dependency error.

---

## 3. deriveState restart parameters explicit
**Fix:** On restart, the Simulator determines `currentCycle` and `currentInnings` as follows:
1. Query the latest persisted ball for the match: `SELECT cycle, innings, ball_in_over FROM balls WHERE match_id = ? ORDER BY seq DESC LIMIT 1`.
2. If **no balls exist** → start at cycle 1, innings 1 (empty DB = cycle 1).
3. If **balls exist** → the latest ball's `(cycle, innings)` are the current ones.
   - If the latest ball's cycle is complete (`isMatchComplete`), `startNextCycle(state)` begins a fresh cycle at `cycle + 1`, innings 1.
   - Otherwise `deriveState(matchId, allBallsForCycle, currentCycle, currentInnings, targetRuns, seed)` is called with the explicitly determined `currentCycle` and `currentInnings`.
4. `targetRuns` is derived from the innings-1 total when it's innings 2 (via `deriveState`'s existing logic from persisted balls); when null, `deriveState` uses the default from the seed.

**Why:** The design said "rebuild MatchState from the database via deriveState" but didn't specify how `currentCycle/currentInnings` are obtained. Making it explicit ensures correct replay from DB, especially after a crash/restart.

---

## 4. Advisory lock key type bigint cast
**Fix:** The advisory lock uses an explicit cast:
```sql
SELECT pg_try_advisory_lock(hashtext('krikbuzz-simulator-demo')::bigint);
```
In code (Node/postgres client): `hashtext('krikbuzz-simulator-demo')` returns `int4`; PostgreSQL's `pg_try_advisory_lock` takes `bigint`. The cast `...::bigint` is written into the query string, so the database receives a `bigint`. Both the acquire query and the release query use the same cast.

**Why:** Without the cast, `hashtext(...)` returns a 32-bit integer and the advisory lock call would error at runtime because PostgreSQL expects `bigint` (64-bit). The design must cast explicitly.

---

## 5. Event bus: add over_start, align payloads
**Fix:** The EventEmitter now emits four message types with payloads aligned to decisions.md:

| Event | Payload | Source |
|---|---|---|
| `ball` | `{ ball, scoreboard }` | After each committed ball transaction |
| `over_end` | `{ actual_bucket, runs, scoreboard }` | After the 6th legal ball of an over (the over's total runs + bucket) |
| `innings_end` | `{ winner, target, scoreboard }` | When innings 2 ends (all out or target reached) |
| `cycle_start` | `{ cycle, innings, scoreboard }` | When a new cycle begins |

Additionally, `over_start` is emitted **at the very start of each tick** (before the ball transaction) with payload `{ over, innings }` — it opens predictions for the upcoming over. The `over_start` message opens predictions for over N+1 when over N's first ball is committed; it locks at over N+1's first ball. This message is sent so late joiners can know which over is currently open.

The payloads for `over_end`, `innings_end`, `cycle_start` are adjusted to include `scoreboard` alongside the existing fields, matching the decisions.md contract where one exists.

**Why:** The design listed only `ball`, `over_end`, `innings_end`, `cycle_start` without payload detail; decisions.md defines `over_start` and specifies payload shapes for `over_end` (`{actual_bucket, runs}`) and others. Aligning ensures WS consumers have a consistent contract.

---

## 6. Two-instance test shares one database
**Fix:** The integration test `shouldNotProduceDuplicateSeqAcrossTwoInstances` runs both simulator instances against the **same** Postgres database. The advisory lock ensures only one generates at a time; the second instance polls the lock every 5 s and becomes the backup. The test verifies that even under concurrent start, `seq` values across all balls are strictly contiguous with no gaps or duplicates, because only the lock holder ever inserts.

**Why:** Advisory locks are database-scoped; for the two-instance test to be meaningful, both instances must connect to the same Postgres instance. Specifying this up front avoids confusion.

---

# Revised Acceptance Checks

Each check below is an integration test on real Postgres with a short interval:

| # | Check | What's verified |
|---|---|---|
| 1 | seq contiguous across restart and with two instances | No gaps, no duplicates, even when two instances start concurrently on the same DB |
| 2 | one over_results row per completed over, none for cut-short | Partial innings overs have no row; complete overs have exactly one |
| 3 | points scored exactly once, in the same transaction as the last ball | `UPDATE … WHERE points IS NULL` + `ON CONFLICT DO NOTHING` makes scoring idempotent; each prediction scored at most once per over |
| 4 | rollback leaves no partial rows | Inject a DB error mid-transaction; assert DB has zero rows for that ball (no partial insert, no stray over_result) |
| 5 | broadcast only after commit | The `ball` WS event is emitted after `COMMIT`; a DB query immediately after the event never finds the ball row missing |
| 6 | a throwing listener never stops the loop | A listener that throws inside `try/catch` logs the error and generation continues |
| 7 | gap over 3 s is logged | If `now − lastTarget > 3000 ms`, a warning is emitted to the console |
| 8 | cycles run 1, 2, 3, 4 with no gaps | After 4 full cycles, all balls' `cycle` values are 1, 2, 3, 4 contiguous (proves the c1→c3→c5 skip bug is fixed) |

---

# Required Code Changes (design only — no code written yet)

1. **`server/src/simulator/scheduler.ts`** — New `Simulator` class:
   - Drift-corrected `setTimeout` loop
   - `pg_try_advisory_lock` with bigint cast on a dedicated connection
   - One transaction per ball with `ROLLBACK` + retry on error
   - Post-commit `EventEmitter` with `try/catch` around each listener
   - State rebuild via `deriveState` with explicit `currentCycle/currentInnings`
   - `startNextCycle` as sole cycle incrementer
   - Ball broadcast payloads include `computeScoreboard(cycle, innings)`
   - `scoreOverPredictions` pure function inline (or imported from `shared/src/simulator.ts`)
   - `over_start` event emitted each tick with `{over, innings}`
   - `stop()`, `pause()`, `resume()` API

2. **`shared/src/simulator.ts`** — Add `scoreOverPredictions` pure function (10/3/0, non-neighbours 0). No reference to `calculatePredictionPoints`.

3. **`shared/src/index.ts`** — Re-export `scoreOverPredictions`; add `WSInningsEnd`, `WSCycleStart`, `WSBall`, `WSOverStart` message types with their payload shapes.

4. **`server/src/ws/handler.ts`** — Add `broadcastBall`, `broadcastOverEnd`, `broadcastInningsEnd`, `broadcastCycleStart`, `broadcastOverStart` WS functions. Payloads include `scoreboard` where decisions.md specifies.

5. **`server/src/index.ts`** — Instantiate `Simulator`, start on boot after lock acquired, wire emitter listeners → WS broadcast functions.

6. **`server/src/simulator/scheduler.test.ts`** — Integration tests on real Postgres covering all 8 acceptance checks above, including the two-instance test sharing one DB.

---

After these fixes are reflected in the design, I'll give final approval to implement. No code yet — build, test, and `sim:stats` output comes after implementation, per your standing instruction.
