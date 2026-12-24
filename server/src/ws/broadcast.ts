import { WebSocket } from 'ws';
import { WSMessage } from '@krikbuzz/shared';

/**
 * Abstraction over how messages reach connected clients of a match.
 *
 * Today: InMemoryBroadcastAdapter (single process, in-memory Map).
 * Later: RedisBroadcastAdapter (publish to Redis, each instance fans out locally).
 * The rest of the app only depends on this interface.
 */
export interface BroadcastAdapter {
  /** Register a WebSocket client for a match. */
  addClient(matchId: string, ws: WebSocket): void;
  /** Unregister a WebSocket client. */
  removeClient(matchId: string, ws: WebSocket): void;
  /** Fan a message to all connected clients of a match. */
  publish(matchId: string, message: WSMessage): void;
  /** Number of connected clients for a match (observability / health checks). */
  getClientCount(matchId: string): number;
}

/**
 * In-memory implementation: one Set<WebSocket> per matchId.
 * Safe for a single server instance. Swap this for Redis later.
 */
export class InMemoryBroadcastAdapter implements BroadcastAdapter {
  private clients = new Map<string, Set<WebSocket>>();

  addClient(matchId: string, ws: WebSocket): void {
    let set = this.clients.get(matchId);
    if (!set) {
      set = new Set();
      this.clients.set(matchId, set);
    }
    set.add(ws);
  }

  removeClient(matchId: string, ws: WebSocket): void {
    const set = this.clients.get(matchId);
    if (set) {
      set.delete(ws);
      if (set.size === 0) {
        this.clients.delete(matchId);
      }
    }
  }

  publish(matchId: string, message: WSMessage): void {
    const set = this.clients.get(matchId);
    if (!set) return;

    const data = JSON.stringify(message);
    for (const ws of set) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(data);
      }
    }
  }

  getClientCount(matchId: string): number {
    return this.clients.get(matchId)?.size ?? 0;
  }
}

/** Singleton used by the rest of the app. Swap this for Redis later. */
export const broadcastAdapter = new InMemoryBroadcastAdapter();
