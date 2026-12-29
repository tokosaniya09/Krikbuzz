import { WebSocket } from 'ws';

export interface ClientInfo {
  ws: WebSocket;
  buffer: string[];
  isReplaying: boolean;
  lastSeqSent: number;
}

const WS_REPLAY_CHUNK = parseInt(process.env.WS_REPLAY_CHUNK || '500', 10);
const WS_REPLAY_MAX = parseInt(process.env.WS_REPLAY_MAX || '5000', 10);
const BUFFER_CAP = 1000;
const BUFFERED_AMOUNT_HIGH_WATER_MARK = 1024 * 1024; // 1 MB
const PING_INTERVAL = 30000;
const PONG_TIMEOUT = 10000;

export class BroadcastAdapter {
  protected clients = new Map<string, Set<ClientInfo>>();
  protected heartbeats = new Map<ClientInfo, ReturnType<typeof setTimeout>>();

  addClient(matchId: string, ws: WebSocket): ClientInfo {
    if (!this.clients.has(matchId)) this.clients.set(matchId, new Set());
    const info: ClientInfo = { ws, buffer: [], isReplaying: false, lastSeqSent: 0 };
    this.clients.get(matchId)!.add(info);
    this.startHeartbeat(info);
    return info;
  }

  removeClient(matchId: string, ws: WebSocket) {
    const set = this.clients.get(matchId);
    if (!set) return;
    for (const c of set) {
      if (c.ws === ws) {
        set.delete(c);
        this.stopHeartbeat(c);
      }
    }
    if (set.size === 0) this.clients.delete(matchId);
  }

  setReplayingClient(ws: WebSocket) {
    const info = this.findClient(ws);
    if (info) info.isReplaying = true;
  }

  removeReplayingClient(ws: WebSocket) {
    const info = this.findClient(ws);
    if (info) info.isReplaying = false;
  }

  findClient(ws: WebSocket): ClientInfo | undefined {
    for (const set of this.clients.values()) {
      for (const c of set) if (c.ws === ws) return c;
    }
    return undefined;
  }

  protected publishLocal(matchId: string, message: any) {
    const set = this.clients.get(matchId);
    if (!set) return;
    const json = JSON.stringify(message);
    for (const c of set) {
      if (c.isReplaying) {
        if (c.ws.bufferedAmount > BUFFERED_AMOUNT_HIGH_WATER_MARK) {
          c.ws.close(1008, 'buffer overflow');
          this.removeClient(matchId, c.ws);
          continue;
        }
        c.buffer.push(json);
        if (c.buffer.length > BUFFER_CAP) {
          c.ws.close(1008, 'buffer overflow');
          this.removeClient(matchId, c.ws);
        }
      } else {
        if (c.ws.readyState === 1 /* OPEN */) {
          c.ws.send(json);
        }
      }
    }
  }

  publish(matchId: string, message: any) {
    this.publishLocal(matchId, message);
  }

  drainBufferedMessagesAndTransition(ws: WebSocket) {
    const info = this.findClient(ws);
    if (!info) return;
    // send buffered in order, skipping seq <= lastSeqSent
    let lastSent = info.lastSeqSent;
    // Drain in a loop to handle messages published during drain
    while (info.buffer.length > 0) {
      const batch = info.buffer.splice(0);
      for (const json of batch) {
        try {
          const msg = JSON.parse(json);
          if (msg.seq !== undefined && msg.seq <= lastSent) continue;
          if (msg.seq !== undefined) lastSent = msg.seq;
          if (ws.readyState === 1) ws.send(json);
        } catch {
          if (ws.readyState === 1) ws.send(json);
        }
      }
    }
    info.lastSeqSent = lastSent;
    info.isReplaying = false;
  }

  startHeartbeat(info: ClientInfo) {
    const ping = () => {
      if (info.ws.readyState !== 1) return;
      info.ws.ping();
      const t = setTimeout(() => {
        info.ws.terminate();
      }, PONG_TIMEOUT);
      this.heartbeats.set(info, t);
    };
    const interval = setInterval(ping, PING_INTERVAL);
    (info.ws as any).__hb = interval;
    info.ws.on('pong', () => {
      const t = this.heartbeats.get(info);
      if (t) clearTimeout(t);
    });
  }

  stopHeartbeat(info: ClientInfo) {
    const interval = (info.ws as any).__hb;
    if (interval) clearInterval(interval);
    const t = this.heartbeats.get(info);
    if (t) clearTimeout(t);
    this.heartbeats.delete(info);
  }
}

export let broadcastAdapter = new BroadcastAdapter();
export { WS_REPLAY_CHUNK, WS_REPLAY_MAX, BUFFER_CAP };
