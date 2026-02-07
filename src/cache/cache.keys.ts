import { createHash } from 'node:crypto';

export const ADDRESS_CACHE_KEY_VERSION = 'v1';
export const ADDRESS_CACHE_SCHEMA_VERSION = 'v2';

export const USPS_TOKEN_KEY = 'usps:token';

export const createAddressHash = (normalizedInput: string): string =>
  createHash('sha256').update(normalizedInput).digest('hex');

export const addressCacheKey = (normalizedInput: string): string =>
  `addr:${ADDRESS_CACHE_KEY_VERSION}:${createAddressHash(normalizedInput)}`;

export const addressLockKey = (normalizedInput: string): string =>
  `lock:addr:${ADDRESS_CACHE_KEY_VERSION}:${createAddressHash(normalizedInput)}`;

export const idempotencyKey = (clientIdOrIp: string, idemKey: string): string =>
  `idem:${ADDRESS_CACHE_KEY_VERSION}:${clientIdOrIp}:${idemKey}`;
