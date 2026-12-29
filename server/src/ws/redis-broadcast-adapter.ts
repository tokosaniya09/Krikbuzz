import { BroadcastAdapter } from './broadcast.js';
import { env } from '../utils/env.js';

const REDIS_CHANNEL_PATTERN = 'match:*:balls';

export const INSTANCE_ID = crypto.randomUUID();

export class RedisBroadcastAdapter extends BroadcastAdapter {
  protected publisher: ReturnType<typeof import('ioredis')> | null = null;
  protected subscriber: ReturnType<typeof import('ioredis')> | null = null;
  protected subscribed = false;
  private readonly instanceId: string;

  constructor(instanceId?: string) {
    super();
    this.instanceId = instanceId ?? INSTANCE_ID;
    if (env.REDIS_URL) {
      this.initRedis().catch((e) => {
        console.error('[redis] Failed to connect, falling back to in-memory broadcast:', e);
      });
    }
  }

  private async initRedis() {
    const Redis = (await import('ioredis')).default;
    this.publisher = new Redis(env.REDIS_URL);
    this.subscriber = new Redis(env.REDIS_URL);

    this.subscriber.on('message', (channel: string, message: string) => {
      this.handleRedisMessage(channel, message);
    });

    await this.subscriber.psubscribe(REDIS_CHANNEL_PATTERN);
    this.subscribed = true;
    console.log(`[redis] Subscribed to ${REDIS_CHANNEL_PATTERN} (instance=${this.instanceId})`);
  }

  private handleRedisMessage(channel: string, message: string) {
    try {
      const parsed = JSON.parse(message);

      // Self-echo prevention: ignore messages published by this instance
      if (parsed.instanceId === this.instanceId) return;

      // Extract matchId from channel: match:{id}:balls
      const match = channel.match(/^match:(.+):balls$/);
      if (!match) return;
      const matchId = match[1];

      // Strip instanceId before local delivery
      const { instanceId, ...rest } = parsed;
      this.publishLocal(matchId, rest);
    } catch (e) {
      console.error('[redis] Failed to handle inbound message:', e);
    }
  }

  publish(matchId: string, message: any) {
    // Deliver to local clients first (synchronous, always works)
    this.publishLocal(matchId, message);

    // Fan out to other server instances via Redis (fire-and-forget)
    if (this.publisher && this.subscribed) {
      const payload = { ...message, instanceId: this.instanceId };
      this.publisher
        .publish(`match:${matchId}:balls`, JSON.stringify(payload))
        .catch((e) => console.error('[redis] Publish failed:', e));
    }
  }

  async close() {
    if (this.subscriber) {
      try {
        await this.subscriber.punsubscribe(REDIS_CHANNEL_PATTERN);
      } catch {
        /* ignore */
      }
      try {
        await this.subscriber.quit();
      } catch {
        /* ignore */
      }
    }
    if (this.publisher) {
      try {
        await this.publisher.quit();
      } catch {
        /* ignore */
      }
    }
  }
}
