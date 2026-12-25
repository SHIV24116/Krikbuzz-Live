import { EventEmitter } from 'node:events';
import Redis from 'ioredis';

const CHANNEL_PREFIX = 'krikbuzz:match:';

export class MatchPubSub {
  constructor() {
    this.emitter = new EventEmitter();
    this.emitter.setMaxListeners(0);
    this.redisPub = null;
    this.redisSub = null;
    this.mode = 'memory';

    const redisUrl = process.env.REDIS_URL;
    if (redisUrl) {
      try {
        this.redisPub = new Redis(redisUrl, { lazyConnect: true, maxRetriesPerRequest: 2 });
        this.redisSub = new Redis(redisUrl, { lazyConnect: true, maxRetriesPerRequest: 2 });
        this.redisSub.on('message', (channel, message) => {
          if (!channel.startsWith(CHANNEL_PREFIX)) return;
          const matchId = channel.slice(CHANNEL_PREFIX.length);
          try {
            const payload = JSON.parse(message);
            this.emitter.emit(matchId, payload);
          } catch {
            // Ignore malformed pubsub payload
          }
        });
        this.redisSub.psubscribe(`${CHANNEL_PREFIX}*`).catch(() => {});
        this.mode = 'redis';
      } catch (err) {
        console.warn('Redis init failed, falling back to in-memory pubsub:', err.message);
        this.mode = 'memory';
      }
    }
  }

  publish(matchId, event) {
    if (this.mode === 'redis' && this.redisPub) {
      this.redisPub.publish(`${CHANNEL_PREFIX}${matchId}`, JSON.stringify(event)).catch(() => {
        this.emitter.emit(matchId, event);
      });
      return;
    }
    this.emitter.emit(matchId, event);
  }

  subscribe(matchId, handler) {
    this.emitter.on(matchId, handler);
    return () => {
      this.emitter.off(matchId, handler);
    };
  }

  async close() {
    if (this.redisPub) await this.redisPub.quit().catch(() => {});
    if (this.redisSub) await this.redisSub.quit().catch(() => {});
  }
}
