# ADR 0003: Multi-Tier Rate Limiting Strategy

## Status
Accepted

## Context
The API needs both perimeter protection and upstream quota protection.

## Decision
Apply Redis-backed `rate-limiter-flexible` with six limiters:
- API per-IP (default 60/min)
- API per-Client-Id when present (default 120/min)
- USPS global (default 10/sec)
- USPS per-IP (default 30/min)
- Census global (default 20/sec)
- Census per-IP (default 60/min)

Headers:
- `X-RateLimit-Limit`
- `X-RateLimit-Remaining`
- `X-RateLimit-Reset`
- `Retry-After` on `429`

## Consequences
Positive:
- Prevents abuse and noisy-neighbor effects.
- Protects USPS quota globally and per caller.
- Allows independent quota control for Census fallback traffic.
- Standard headers allow clients to self-throttle.

Negative:
- Additional Redis load per request.
- Bursty workloads may still receive temporary 429 responses.
