import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type Redis from 'ioredis';
import { PinoLogger } from 'nestjs-pino';

import { AppException } from '../common/errors/app.exception';

import { REDIS_CLIENT } from './cache.constants';

@Injectable()
export class CacheService {
  public constructor(
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(CacheService.name);
  }

  public async ping(): Promise<boolean> {
    try {
      const result = await this.redis.ping();
      return result === 'PONG';
    } catch (error) {
      this.logger.error({ err: error }, 'Redis ping failed');
      return false;
    }
  }

  public async getJson<T>(key: string): Promise<T | null> {
    try {
      const raw = await this.redis.get(key);
      if (!raw) {
        return null;
      }
      return JSON.parse(raw) as T;
    } catch (error) {
      this.logger.error({ err: error, key }, 'Redis get failed');
      throw this.dependencyUnavailable();
    }
  }

  public async setJson<T>(key: string, value: T, ttlSeconds: number): Promise<void> {
    try {
      await this.redis.set(key, JSON.stringify(value), 'EX', ttlSeconds);
    } catch (error) {
      this.logger.error({ err: error, key }, 'Redis set failed');
      throw this.dependencyUnavailable();
    }
  }

  public async ttl(key: string): Promise<number> {
    try {
      const ttlSeconds = await this.redis.ttl(key);
      return ttlSeconds > 0 ? ttlSeconds : 0;
    } catch (error) {
      this.logger.error({ err: error, key }, 'Redis ttl failed');
      throw this.dependencyUnavailable();
    }
  }

  public async setNx(key: string, value: string, ttlSeconds: number): Promise<boolean> {
    try {
      const result = await this.redis.set(key, value, 'EX', ttlSeconds, 'NX');
      return result === 'OK';
    } catch (error) {
      this.logger.error({ err: error, key }, 'Redis setnx failed');
      throw this.dependencyUnavailable();
    }
  }

  public async delete(key: string): Promise<void> {
    try {
      await this.redis.del(key);
    } catch (error) {
      this.logger.error({ err: error, key }, 'Redis delete failed');
      throw this.dependencyUnavailable();
    }
  }

  private dependencyUnavailable(): AppException {
    return new AppException(
      HttpStatus.SERVICE_UNAVAILABLE,
      'DEPENDENCY_UNAVAILABLE',
      'Redis dependency unavailable',
    );
  }
}
