# ADR 0002: Address Caching, Negative Caching, and Stampede Lock

## Status
Accepted

## Context
Address validation requests are retry-heavy and can repeat for identical input. External USPS calls are quota-bound and higher latency than Redis.

## Decision
- Cache key: `addr:v1:<sha256(normalizedInput)>`
- Payload includes `schemaVersion: v1` for safe future migrations.
- TTL policy:
  - `valid/corrected`: 7 days (`CACHE_TTL_VALID_SECONDS`)
  - `unverifiable`: 1 hour (`CACHE_TTL_UNVERIFIABLE_SECONDS`)
- Stampede lock key: `lock:addr:v1:<hash>`, TTL 5s default.
- If lock is busy, poll cache every 250ms up to 2s; then return `503 DEPENDENCY_BUSY` + `Retry-After: 1`.

## Consequences
Positive:
- Significant reduction in repeated USPS calls.
- Controlled behavior during concurrent same-key bursts.
- Short negative cache prevents stale unverifiable states from persisting.

Negative:
- Lock polling adds temporary 503 behavior during extreme contention.
- Additional Redis operations per miss path.
