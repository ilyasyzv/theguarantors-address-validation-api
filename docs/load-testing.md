# Load Testing Guide

This repository includes lightweight, dependency-free load test scripts for local verification.

## Latency and Error Budgets

Current baseline budgets:
- `p95 latency <= 1200ms`
- `error rate <= 1.0%`

These are local engineering budgets for regression checks, not production SLO guarantees.

## Preconditions

- API running on `http://localhost:3000`
- Redis available
- For deterministic local runs, prefer `ADDRESS_PROVIDER=census`

## 1) Latency Budget Check

Runs repeated unique requests and computes min/avg/p95/max latency plus error rate.

```bash
npm run load:test:latency
```

Optional overrides:

```bash
ITERATIONS=200 P95_BUDGET_MS=1000 ERROR_BUDGET_PERCENT=0.5 npm run load:test:latency
```

## 2) Rate Limiter Check

Sends high-volume unique requests with one `X-Client-Id` and expects `429` responses.

```bash
npm run load:test:rate-limit
```

Optional overrides:

```bash
REQUESTS=160 CLIENT_ID=rl-client-2 npm run load:test:rate-limit
```

## Notes

- Scripts intentionally use unique addresses to avoid cache short-circuiting.
- Rate-limit output includes a final header dump to inspect `Retry-After` and `X-RateLimit-*` headers.
- These scripts are intended for CI smoke or local engineer validation, not as a full performance suite.
