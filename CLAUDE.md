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
