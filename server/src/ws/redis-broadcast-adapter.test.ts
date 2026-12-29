import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { RedisBroadcastAdapter } from './redis-broadcast-adapter.js';

let messageHandler: ((channel: string, message: string) => void) | null = null;
const mockPublish = vi.fn().mockResolvedValue(1);
const mockPsubscribe = vi.fn().mockResolvedValue(undefined);
const mockPunsubscribe = vi.fn().mockResolvedValue(undefined);
const mockQuit = vi.fn().mockResolvedValue(undefined);

vi.mock('ioredis', () => {
  return {
    default: class {
      on(event: string, cb: any) {
        if (event === 'message') {
          messageHandler = cb;
        }
      }
      publish = mockPublish;
      psubscribe = mockPsubscribe;
      punsubscribe = mockPunsubscribe;
      quit = mockQuit;
    },
  };
});

describe('RedisBroadcastAdapter', () => {
  let adapter: RedisBroadcastAdapter;

  beforeEach(() => {
    vi.clearAllMocks();
    messageHandler = null;
    adapter = new RedisBroadcastAdapter('test-instance');
  });

  afterEach(async () => {
    await adapter.close().catch(() => {});
  });

  it('delivers messages to local clients via publishLocal', () => {
    const mockWs: any = { readyState: 1, send: vi.fn(), close: vi.fn(), terminate: vi.fn(), ping: vi.fn(), on: vi.fn(), bufferedAmount: 0 };
    adapter.addClient('match1', mockWs);
    adapter.publish('match1', { type: 'ball', seq: 1 });
    expect(mockWs.send).toHaveBeenCalledWith(JSON.stringify({ type: 'ball', seq: 1 }));
  });

  it('publishes to Redis when publisher is set up', () => {
    const mockWs: any = { readyState: 1, send: vi.fn(), close: vi.fn(), terminate: vi.fn(), ping: vi.fn(), on: vi.fn(), bufferedAmount: 0 };
    adapter.addClient('match1', mockWs);

    (adapter as any).publisher = { publish: mockPublish };
    (adapter as any).subscribed = true;

    adapter.publish('match1', { type: 'ball', seq: 1 });

    expect(mockWs.send).toHaveBeenCalledWith(JSON.stringify({ type: 'ball', seq: 1 }));
    expect(mockPublish).toHaveBeenCalledWith(
      'match:match1:balls',
      expect.stringContaining('"type":"ball"')
    );
  });

  it('self-echo prevention: skips messages from same instance', () => {
    const mockWs: any = { readyState: 1, send: vi.fn(), close: vi.fn(), terminate: vi.fn(), ping: vi.fn(), on: vi.fn(), bufferedAmount: 0 };
    adapter.addClient('match1', mockWs);

    (adapter as any).subscriber = {};
    // Trigger initRedis or directly invoke private handleRedisMessage via subclass/as any
    const message = JSON.stringify({ type: 'ball', seq: 5, instanceId: 'test-instance' });
    (adapter as any).handleRedisMessage('match:match1:balls', message);

    expect(mockWs.send).toHaveBeenCalledTimes(0);
  });

  it('delivers Redis messages from other instances to local clients', () => {
    const mockWs: any = { readyState: 1, send: vi.fn(), close: vi.fn(), terminate: vi.fn(), ping: vi.fn(), on: vi.fn(), bufferedAmount: 0 };
    adapter.addClient('match1', mockWs);

    const message = JSON.stringify({ type: 'ball', seq: 9, instanceId: 'other-instance' });
    (adapter as any).handleRedisMessage('match:match1:balls', message);

    expect(mockWs.send).toHaveBeenCalledWith(JSON.stringify({ type: 'ball', seq: 9 }));
  });

  it('ignores messages on non-match channels', () => {
    const mockWs: any = { readyState: 1, send: vi.fn(), close: vi.fn(), terminate: vi.fn(), ping: vi.fn(), on: vi.fn(), bufferedAmount: 0 };
    adapter.addClient('match1', mockWs);

    const message = JSON.stringify({ type: 'ball', seq: 9, instanceId: 'other' });
    (adapter as any).handleRedisMessage('other:channel', message);

    expect(mockWs.send).toHaveBeenCalledTimes(0);
  });
});
