# KrikBuzz

Requirements live in PROBLEM.md (in the project root). Read it before proposing any design or code.

**Before starting any work, read `docs/PROJECT_LOG.md` and `docs/decisions.md` first.** They contain the current status, how to run, phase history, errors/fixes, open issues, and all architectural decisions.

## Stack

- TypeScript throughout.
- One repo with `web/` (Next.js), `server/` (Express + ws), `shared/` (shared types/messages).
- PostgreSQL with Drizzle ORM.
- Roles: `fan` and `admin` only — no other roles.

## How we work

- One phase at a time. Every feature must reach an acceptable standard before we improve any of them.
- **ASK BEFORE ANY ACTION** — Do not write code, create files, run commands, commit, or make decisions without explicit user approval. If there is ambiguity, ask.
- Before coding, give a short plan and wait for the user's approval.
- Explain trade-offs when there is a real choice.
- Keep changes small enough for the user to review.
- Claude writes all the code; the user reviews it.
- Before coding scoring, reconnect replay, or prediction locking: explain the design and its failure cases, and wait for approval.
- After writing it: walk the user through the code, show tests for those failure cases, and quiz them on it before committing.
- Add tests with each feature, and show the user how to run them.
- Never commit secrets. Say so when unsure about anything, including secrets.

## Known Issues & Fixes
- **Inconsistency**: `ball_in_over` CHECK in `schema.ts` was 1-6, but DB and logic use 0-6 (0 for extras). Fixed to 0-6.
- **Enum Mismatch**: `wicket_type` in DB included 'obstructing', but shared `WICKET_TYPES` did not. Added 'obstructing' to shared types.
- **Simulator Imports**: `scheduler.ts` was importing `scoreOverPredictions` from `@krikbuzz/shared` which was not exported. Removed.
- **Simulator DB mapping**: `scheduler.ts` was using camelCase for DB columns (e.g., `extraType`) while schema uses snake_case (`extra_type`). Fixed in `transactionBall`.
- **Simulator first-tick delay**: `start()` scheduled the first tick after 2500ms via `scheduleNext()` default; tests waited only 800ms → 0 balls generated. Fixed: `start()` calls `scheduleNext(0)` so the first tick fires immediately.
- **scheduleNext ignored explicit delay param**: The `delayMs` parameter was never used — it always computed drift-corrected delay regardless. Fixed: explicit delays (0 immediate, 1000 backoff) now bypass drift correction.
- **Throwing listener kills simulator loop**: `simulatorEvents.emit()` calls crashed the tick loop when a listener threw. Added `safeEmit()` wrapper that swallows per-listener errors so one throwing listener never stops the loop; all emit sites now use `safeEmit`.
- **Cycle numbering off-by-one**: `startNextCycle` increments cycle; first match completion produces cycle 2. Test expectation corrected to [1, 2, 3, 4].

## Phases

1. Setup and schema
2. Auth
3. Simulator and scoreboard
4. Realtime
5. Predictions
6. Chat
7. AI
8. Final cleanup

Each feature gets its screen in the same phase. Deploy after every phase.
