import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import type { ThrottlerStorage } from '@nestjs/throttler';
import { Redis } from 'ioredis';
import { env } from '../config/env.js';

/**
 * Hit counters in Redis, so every instance of the app shares one count per client.
 *
 * The increment and the expiry are one atomic script: two requests arriving at the
 * same moment cannot both slip under the limit, and a counter never outlives its window.
 */
const INCREMENT = `
local hits = KEYS[1]
local blocked = KEYS[2]
local ttl = tonumber(ARGV[1])
local limit = tonumber(ARGV[2])
local blockTtl = tonumber(ARGV[3])

local blockedFor = redis.call('PTTL', blocked)
if blockedFor > 0 then
  local total = tonumber(redis.call('GET', hits) or '0')
  return {total, redis.call('PTTL', hits), 1, blockedFor}
end

local total = redis.call('INCR', hits)
if total == 1 then
  redis.call('PEXPIRE', hits, ttl)
end
local expiresIn = redis.call('PTTL', hits)
if total > limit and blockTtl > 0 then
  redis.call('SET', blocked, '1', 'PX', blockTtl)
  return {total, expiresIn, 1, blockTtl}
end
return {total, expiresIn, 0, 0}
`;

/** Redis answers in milliseconds; the throttler expects whole seconds, rounded up. */
function toSeconds(ms: number): number {
  return ms > 0 ? Math.ceil(ms / 1000) : 0;
}

/** What the throttler expects back from `increment`, taken from the storage contract itself. */
type ThrottlerStorageRecord = Awaited<ReturnType<ThrottlerStorage['increment']>>;

@Injectable()
export class RedisThrottlerStorage implements ThrottlerStorage, OnModuleDestroy {
  private readonly logger = new Logger(RedisThrottlerStorage.name);
  // Commands wait for the connection; they fail only if Redis does not answer after one retry.
  private readonly redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 1 });

  /**
   * Fails open: if Redis is unreachable, requests are let through and the
   * outage is logged. Refusing every request because a cache is down would
   * turn a partial outage into a total one.
   */
  async increment(
    key: string,
    ttl: number,
    limit: number,
    blockDuration: number,
    throttlerName: string,
  ): Promise<ThrottlerStorageRecord> {
    const hitsKey = `throttle:${throttlerName}:${key}`;
    const blockedKey = `${hitsKey}:blocked`;
    try {
      const [totalHits, expiresIn, blocked, blockExpiresIn] = (await this.redis.eval(
        INCREMENT,
        2,
        hitsKey,
        blockedKey,
        ttl,
        limit,
        blockDuration,
      )) as [number, number, number, number];
      // The throttler's contract is in seconds (it sets Retry-After from these).
      return {
        totalHits,
        timeToExpire: toSeconds(expiresIn),
        isBlocked: blocked === 1,
        timeToBlockExpire: toSeconds(blockExpiresIn),
      };
    } catch (error) {
      this.logger.error(`Rate-limit store unavailable, letting the request through: ${(error as Error).message}`);
      return { totalHits: 0, timeToExpire: 0, isBlocked: false, timeToBlockExpire: 0 };
    }
  }

  async onModuleDestroy(): Promise<void> {
    this.redis.disconnect();
  }
}
