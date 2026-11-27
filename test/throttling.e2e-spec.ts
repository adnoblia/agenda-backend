import { randomUUID } from 'node:crypto';
import { RedisThrottlerStorage } from '../src/throttling/redis-throttler.storage.js';

/**
 * The counter in Redis: it counts, blocks once the limit is passed, and frees
 * the client when its window ends. Against the real Redis of the test environment.
 */
describe('Rate-limit storage in Redis (e2e)', () => {
  let storage: RedisThrottlerStorage;

  beforeAll(() => {
    storage = new RedisThrottlerStorage();
  });

  afterAll(async () => {
    await storage.onModuleDestroy();
  });

  it('lets requests through up to the limit, then blocks with a retry time', async () => {
    const key = `test-${randomUUID()}`;
    const results = [];
    for (let i = 0; i < 4; i++) {
      results.push(await storage.increment(key, 60_000, 3, 60_000, 'default'));
    }

    expect(results.map((r) => r.totalHits)).toEqual([1, 2, 3, 4]);
    expect(results.map((r) => r.isBlocked)).toEqual([false, false, false, true]);
    expect(results[3]!.timeToBlockExpire).toBeGreaterThan(0);
  });

  it('keeps each client on its own counter', async () => {
    const a = `a-${randomUUID()}`;
    const b = `b-${randomUUID()}`;
    await storage.increment(a, 60_000, 1, 60_000, 'default');
    const second = await storage.increment(a, 60_000, 1, 60_000, 'default');
    const first = await storage.increment(b, 60_000, 1, 60_000, 'default');

    expect(second.isBlocked).toBe(true);
    expect(first.isBlocked).toBe(false);
  });

  it('counts a window that expires and starts over', async () => {
    const key = `window-${randomUUID()}`;
    await storage.increment(key, 200, 5, 0, 'default');
    await new Promise((resolve) => setTimeout(resolve, 300));
    const again = await storage.increment(key, 200, 5, 0, 'default');

    expect(again.totalHits).toBe(1);
  });
});
