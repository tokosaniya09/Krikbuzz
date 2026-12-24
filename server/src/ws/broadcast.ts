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
  /** Mark a client as being in replay mode. */
  setReplayingClient(ws: WebSocket): void;
  /** Remove a client from replay mode. */
  removeReplayingClient(ws: WebSocket): void;
  /** Check if a client is in replay mode. */
  isReplayingClient(ws: WebSocket): boolean;
  /** Buffer a message for a client instead of sending immediately. */
  bufferMessage(ws: WebSocket, message: WSMessage): void;
  /** Flush buffered messages for a client. */
  flushBufferedMessages(ws: WebSocket): void;
}

/**
 * In-memory implementation: one Set<WebSocket> per matchId.
 * Safe for a single server instance. Swap this for Redis later.
 */
export class InMemoryBroadcastAdapter implements BroadcastAdapter {
  private clients = new Map<string, Set<WebSocket>>();
  /** Clients currently in replay mode — their live balls must be buffered. */
  private replayingClients = new Set<WebSocket>();
  /** Buffered messages per replaying client, kept in seq order. */
  private bufferedMessages = new Map<WebSocket, WSMessage[]>();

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
      // Remove from replaying set if the client disconnects
      this.replayingClients.delete(ws);
      // Flush and clear buffered messages on disconnect
      this.flushBufferedMessages(ws);
    }
  }

  /**
   * Mark a client as being in replay mode.
   * While replay is in progress, live balls for this client will be buffered
   * instead of sent immediately, and flushed after replay completes.
   */
  setReplayingClient(ws: WebSocket): void {
    this.replayingClients.add(ws);
    this.bufferedMessages.set(ws, []);
  }

  /**
   * Remove a client from replay mode.
   * After removal, the client receives live balls normally.
   */
  removeReplayingClient(ws: WebSocket): void {
    this.replayingClients.delete(ws);
    this.bufferedMessages.delete(ws);
  }

  /**
   * Check if a client is currently in replay mode.
   */
  isReplayingClient(ws: WebSocket): boolean {
    return this.replayingClients.has(ws);
  }

  /**
   * Buffer a message for a replaying client instead of sending immediately.
   * The message will be flushed after replay completes.
   */
  bufferMessage(ws: WebSocket, message: WSMessage): void {
    const buffer = this.bufferedMessages.get(ws);
    if (buffer) {
      buffer.push(message);
    }
  }

  /**
   * Flush all buffered messages for a client in order, sending each as an individual
   * WebSocket message in the same format as normal broadcasts. Then clear the buffer.
   */
  flushBufferedMessages(ws: WebSocket): void {
    const buffer = this.bufferedMessages.get(ws);
    if (buffer) {
      for (const message of buffer) {
        if (ws.readyState === WebSocket.OPEN) {
          const data = JSON.stringify(message);
          ws.send(data);
        }
      }
      this.bufferedMessages.delete(ws);
    }
  }

  /**
   * Drain all buffered messages for a client and transition to normal live broadcasting.
   * This operation is atomic with respect to new events: while draining, new events
   * are also buffered (since the client stays in replay mode), and only after the
   * buffer is empty does the client switch to normal live delivery.
   * Each buffered message is sent individually, preserving sequence order.
   */
  drainBufferedMessagesAndTransition(ws: WebSocket): void {
    // Keep the client in replay mode during the entire drain operation
    // so that new live events arriving here are also buffered, not sent immediately
    const buffer = this.bufferedMessages.get(ws);
    if (!buffer || buffer.length === 0) {
      // No buffered messages — transition immediately
      this.removeReplayingClient(ws);
      return;
    }

    // Drain each buffered message individually
    for (const message of buffer) {
      if (ws.readyState === WebSocket.OPEN) {
        const data = JSON.stringify(message);
        ws.send(data);
      }
    }
    // Clear the buffer — new events arriving after this point will be handled
    // by the normal publish() path, which will buffer them since we haven't
    // removed the replaying client yet
    this.bufferedMessages.delete(ws);

    // Now switch to normal live broadcasting
    this.removeReplayingClient(ws);
  }

  publish(matchId: string, message: WSMessage): void {
    const set = this.clients.get(matchId);
    if (!set) return;

    const data = JSON.stringify(message);
    for (const ws of set) {
      if (ws.readyState === WebSocket.OPEN) {
        if (this.isReplayingClient(ws)) {
          // Buffer the message for later replay flush
          this.bufferMessage(ws, message);
        } else {
          ws.send(data);
        }
      }
    }
  }

  getClientCount(matchId: string): number {
    return this.clients.get(matchId)?.size ?? 0;
  }
}

/** Singleton used by the rest of the app. Swap this for Redis later. */
export const broadcastAdapter = new InMemoryBroadcastAdapter();