import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import type { ThrottlerStorage } from '@nestjs/throttler';
import { Redis } from 'ioredis';
import { env } from '../config/env.js';

/**
 * Contadores de solicitudes en Redis, para que todas las instancias de la app compartan un mismo conteo por cliente.
 *
 * El incremento y la expiración son un solo script atómico: dos solicitudes que llegan en el
 * mismo instante no pueden colarse ambas bajo el límite, y un contador nunca sobrevive a su ventana.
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

/** Redis responde en milisegundos; el limitador espera segundos enteros, redondeados hacia arriba. */
function toSeconds(ms: number): number {
  return ms > 0 ? Math.ceil(ms / 1000) : 0;
}

/** Lo que el limitador espera recibir de `increment`, tomado del propio contrato del almacenamiento. */
type ThrottlerStorageRecord = Awaited<ReturnType<ThrottlerStorage['increment']>>;

@Injectable()
export class RedisThrottlerStorage implements ThrottlerStorage, OnModuleDestroy {
  private readonly logger = new Logger(RedisThrottlerStorage.name);
  // Los comandos esperan a la conexión; solo fallan si Redis no responde tras un reintento.
  private readonly redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 1 });

  /**
   * Falla en abierto: si Redis no está disponible, se dejan pasar las solicitudes y se
   * registra la caída. Rechazar todas las solicitudes porque una caché está caída
   * convertiría una caída parcial en una total.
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
      // El contrato del limitador está en segundos (con esto fija Retry-After).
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
