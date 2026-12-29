---
name: redis-implementation
description: Plan for replacing in-memory WebSocket broadcast with Redis pub/sub adapter
metadata:
  type: project
---

## Goal
Replace the in-memory `BroadcastAdapter` with a Redis-backed `RedisBroadcastAdapter` (ioredis pub/sub on `match:{id}:balls` channels) so WebSocket messages scale across multiple server instances (Phase 4, G1 requirement in PROBLEM.md).

## Design
- `server/src/ws/broadcast.ts`: change `broadcastAdapter` from `const` to `let` so it can be reassigned at startup (ESM live bindings mean `handler.ts` sees the new value).
- `server/src/ws/redis-broadcast-adapter.ts`: `RedisBroadcastAdapter extends BroadcastAdapter`.
  - Separate ioredis publisher + subscriber connections.
  - Publisher publishes `{ instanceId, matchId, msg }` to `match:{id}:balls`.
  - Subscriber `psubscribe('match:*:balls')`; on message, skip if `instanceId === myInstanceId` (self-echo), else `super.publish(channelMatchId, msg)`.
  - `publish()` delivers locally (sync) then publishes to Redis (async, fire-and-forget with `.catch()`).
- `server/src/index.ts`: if `REDIS_URL` is set, instantiate `RedisBroadcastAdapter`, reassign `broadcastAdapter`, handle connection failure by falling back to in-memory.
- `server/src/ws/handler.ts`: no changes needed — it uses the live `broadcastAdapter` binding.
- Add `REDIS_URL` to `.env` and `.env.example`.
- Tests: `server/src/ws/redis-broadcast-adapter.test.ts` with mocked ioredis.

## Files to change
1. `server/package.json` — add `ioredis` (+ `@types/ioredis` if needed)
2. `.env` — add `REDIS_URL`
3. `.env.example` — add `REDIS_URL`
4. `server/src/ws/broadcast.ts` — `let broadcastAdapter`
5. `server/src/ws/redis-broadcast-adapter.ts` — new file
6. `server/src/index.ts` — conditional Redis adapter wiring
7. `server/src/ws/redis-broadcast-adapter.test.ts` — new test file
8. `docs/PROJECT_LOG.md` — record the change

## Open questions
- Whether to `await` Redis publish before local delivery (chosen: local first, Redis async after)