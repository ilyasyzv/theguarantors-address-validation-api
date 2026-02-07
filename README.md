# theGuarantors Address Validation API

Production-like NestJS backend service that validates and standardizes US property addresses using USPS OAuth APIs as the source of truth, with optional Census fallback for local DX and USPS outage tolerance.

## Overview
This service exposes:
- `POST /validate-address`
- `GET /health`
- `GET /api-docs`
- `GET /internal/metrics` (internal observability snapshot)

Core capabilities:
- Best-effort normalization + parsing for free-form US addresses
- Provider abstraction with configurable `usps|census|auto` strategy
- USPS OAuth token management with Redis cache (`usps:token`)
- Redis-backed response caching with versioned keys and negative caching
- Stampede lock + polling to avoid duplicate upstream calls
- Idempotency replay support (`Idempotency-Key`)
- Multi-tier Redis-backed rate limiting
- Structured logging (`nestjs-pino`) with request correlation (`X-Request-Id`)
- OpenAPI/Swagger at `/api-docs`
- Internal in-memory metrics snapshot with SLO summary logging

## Manual Test Requests
All curl-based smoke and behavior checks are documented in:
- `docs/manual-test-requests.md`

## Request Flow
`POST /validate-address` request processing order:
1. Resolve `requestId` (`X-Request-Id` if provided; generated otherwise).
2. Validate body (`address` required, string, non-empty, max length).
3. Normalize input string.
4. Best-effort parse into components and warnings.
5. If `Idempotency-Key` exists, replay check in Redis (`idem:v1:<clientIdOrIp>:<key>`).
6. Compute cache key `addr:v1:<sha256(normalizedInput)>`, read cache.
7. Enforce API rate limiters (per-IP and per-`X-Client-Id` when provided).
8. Acquire lock `lock:addr:v1:<hash>`.
9. If lock busy, poll cache every `LOCK_POLL_INTERVAL_MS` up to `LOCK_POLL_TIMEOUT_MS`; if still missing return `503 DEPENDENCY_BUSY` + `Retry-After: 1`.
10. Build structured provider input from parsed components.
11. Resolve provider strategy from `ADDRESS_PROVIDER`:
    - `usps`: USPS only
    - `census`: Census only
    - `auto`: USPS first, fallback to Census on USPS misconfiguration/upstream failure/circuit-open
12. Enforce upstream limiters and call the selected provider.
13. Derive status (`valid|corrected|unverifiable`) + corrections/warnings/confidence.
14. Cache result with status-based TTL, write idempotency result (if present), release lock, return response.

## Architecture
```mermaid
flowchart TD
  Client[API Client] --> API[NestJS Controller]
  API --> AddrSvc[AddressService Orchestrator]
  AddrSvc --> Norm[NormalizationService]
  AddrSvc --> Parse[ParsingService]
  AddrSvc --> Status[StatusDerivationService]
  AddrSvc --> Idem[IdempotencyService]
  AddrSvc --> Cache[CacheService]
  AddrSvc --> Lock[LockService]
  AddrSvc --> RL[RateLimiterService]
  AddrSvc --> USPS[UspsClient / USPS provider]
  AddrSvc --> Census[CensusClient / Census provider]
  USPS --> OAuth[USPS OAuth Token Endpoint]
  USPS --> Validate[USPS Address Validation Endpoint]
  Census --> CensusApi[Census Geocoder Endpoint]
  Cache --> Redis[(Redis)]
  Idem --> Redis
  Lock --> Redis
  RL --> Redis
  USPS --> Redis
```

## Repository Structure
```text
.
├── src/
│   ├── main.ts
│   ├── app.module.ts
│   ├── common/
│   │   ├── config/
│   │   ├── errors/
│   │   ├── logging/
│   │   ├── middleware/
│   │   └── observability/
│   ├── address/
│   │   ├── address.module.ts
│   │   ├── address.controller.ts
│   │   ├── dto/
│   │   ├── interceptors/
│   │   ├── providers/
│   │   └── services/
│   ├── usps/
│   ├── census/
│   ├── cache/
│   ├── rate-limit/
│   └── health/
├── test/
├── docs/
│   ├── adr/
│   └── load-testing.md
├── scripts/
├── .github/workflows/
├── Dockerfile
├── docker-compose.yml
└── README.md
```

## API Contract

### `POST /validate-address`
Request body:
```json
{
  "address": "free-form address string"
}
```

Optional headers:
- `X-Client-Id`
- `Idempotency-Key`
- `X-Request-Id`

Success shape (`200`):
```json
{
  "requestId": "uuid",
  "status": "valid",
  "normalizedInput": "123 Main St, New York, NY 10001",
  "parsed": {
    "street": "Main St",
    "number": "123",
    "unit": null,
    "city": "NEW YORK",
    "state": "NY",
    "zip": "10001"
  },
  "standardizedAddress": {
    "street": "MAIN ST",
    "number": "123",
    "unit": null,
    "city": "NEW YORK",
    "state": "NY",
    "zip": "10001",
    "zip4": "1234"
  },
  "corrections": ["Added ZIP+4"],
  "warnings": [],
  "confidence": 0.9,
  "source": "USPS | CENSUS",
  "cache": {
    "hit": false,
    "key": "addr:v1:...",
    "ttlSeconds": 604800
  }
}
```

Error shape (all errors):
```json
{
  "errorCode": "VALIDATION_ERROR",
  "message": "Request validation failed",
  "details": {},
  "requestId": "uuid",
  "timestamp": "2026-02-06T15:40:10.019Z"
}
```

Status mapping:
- `400` -> `VALIDATION_ERROR`
- `429` -> `RATE_LIMITED`
- `502` -> `USPS_UPSTREAM_ERROR`
- `503` -> `DEPENDENCY_UNAVAILABLE` or `DEPENDENCY_BUSY`

Provider note:
- `source=USPS`: deliverability means USPS-verified.
- `source=CENSUS`: deliverability means Census match only, not USPS database verification.

### `GET /health`
Response:
```json
{
  "status": "ok",
  "uptimeSeconds": 123,
  "version": "1.0.0",
  "redis": "up"
}
```

`/validate-address` is fail-closed for Redis dependency errors (`503 DEPENDENCY_UNAVAILABLE`).

### `GET /api-docs`
Swagger UI with complete schema definitions and examples (valid/corrected/unverifiable and 400/429/502/503 responses).

### `GET /internal/metrics`
Internal in-memory metrics snapshot for local diagnostics:
- request counters (success/error/status/source)
- cache and idempotency replay counters
- latency stats (min/avg/p50/p95/p99/max)
- SLO summary fields and target checks

## Rate Limiting
Redis-backed `rate-limiter-flexible` limiters:
- API per-IP: `RATE_LIMIT_API_IP_POINTS` / `RATE_LIMIT_API_IP_DURATION_SECONDS`
- API per-clientId: `RATE_LIMIT_API_CLIENT_POINTS` / `RATE_LIMIT_API_CLIENT_DURATION_SECONDS`
- USPS global: `RATE_LIMIT_USPS_GLOBAL_POINTS` / `RATE_LIMIT_USPS_GLOBAL_DURATION_SECONDS`
- USPS per-IP: `RATE_LIMIT_USPS_IP_POINTS` / `RATE_LIMIT_USPS_IP_DURATION_SECONDS`
- Census global: `RATE_LIMIT_CENSUS_GLOBAL_POINTS` / `RATE_LIMIT_CENSUS_GLOBAL_DURATION_SECONDS`
- Census per-IP: `RATE_LIMIT_CENSUS_IP_POINTS` / `RATE_LIMIT_CENSUS_IP_DURATION_SECONDS`

Headers:
- `X-RateLimit-Limit`
- `X-RateLimit-Remaining`
- `X-RateLimit-Reset` (epoch seconds)
- `Retry-After` (on `429`)

## Caching Policy
- Cache key: `addr:v1:<sha256(normalizedInput)>`
- Payload includes `schemaVersion: "v1"`
- TTL:
  - `valid/corrected`: `CACHE_TTL_VALID_SECONDS` (default 604800)
  - `unverifiable`: `CACHE_TTL_UNVERIFIABLE_SECONDS` (default 3600)
- Stampede lock:
  - key: `lock:addr:v1:<hash>`
  - ttl: `LOCK_TTL_SECONDS` (default 5)
  - busy handling: cache polling (`LOCK_POLL_INTERVAL_MS`, `LOCK_POLL_TIMEOUT_MS`) then `503 DEPENDENCY_BUSY`.

## Idempotency Behavior
If `Idempotency-Key` is present:
- Store final response under `idem:v1:<clientIdOrIp>:<idempotencyKey>`
- TTL: `IDEMPOTENCY_TTL_SECONDS` (default 600)
- Repeated key returns stored response immediately with warning: `Idempotency replay`

## Provider Selection and Fallback
- `ADDRESS_PROVIDER=usps`: USPS only. Upstream issues are returned as USPS errors (no fallback).
- `ADDRESS_PROVIDER=census`: Census only. Useful for local testing without USPS credentials.
- `ADDRESS_PROVIDER=auto` (default): USPS first, then Census fallback when USPS credentials are missing, USPS times out/fails, or circuit breaker is open.
- Compliance note: USPS is the only authoritative USPS-database verification path. Census is a matching/geocoding fallback for DX and resilience.
- Current project setup note: until USPS business account credentials are available, local development and demos run with `ADDRESS_PROVIDER=census`.

## Design Guarantees
- Source semantics:
  - `source=USPS` means USPS database verification semantics.
  - `source=CENSUS` means geocoder match semantics and is not USPS deliverability verification.
- Dependency stance:
  - Redis is a required dependency for `/validate-address`; Redis failures return `503 DEPENDENCY_UNAVAILABLE`.
- Rate limiter behavior:
  - API limiters are evaluated before lock/provider execution.
  - Upstream protection limiters are evaluated immediately before external provider calls.
  - When multiple limits are near exhaustion, the first failing limiter returns `429 RATE_LIMITED`.
- Cache and idempotency behavior:
  - Address cache short-circuits repeated requests by normalized input.
  - Idempotency keys short-circuit client retries and preserve replay safety.
  - Idempotency entries are persisted even when the first keyed response comes from address cache.

## USPS Integration Notes
- Uses USPS OAuth2 Bearer flow (no legacy XML Web Tools).
- Config:
  - `USPS_API_BASE_URL`
  - `USPS_CLIENT_ID`
  - `USPS_CLIENT_SECRET`
  - `USPS_OAUTH_TOKEN_URL` (optional; defaults to `<USPS_API_BASE_URL>/oauth2/v3/token`)
- Token caching:
  - key: `usps:token`
  - TTL: `expires_in - USPS_TOKEN_BUFFER_SECONDS`
- OAuth request format:
  - `POST /oauth2/v3/token`
  - JSON body: `client_id`, `client_secret`, `grant_type=client_credentials`
- Address verification request format:
  - `GET /addresses/v3/address`
  - query params: `streetAddress`, `secondaryAddress`, `city`, `state`, `ZIPCode`, `ZIPPlus4`
- Client resiliency:
  - strict timeout (`USPS_HTTP_TIMEOUT_MS`)
  - limited retries + exponential backoff (`USPS_HTTP_RETRY_COUNT`, `USPS_HTTP_RETRY_BASE_DELAY_MS`)
  - upstream error mapping to `502 USPS_UPSTREAM_ERROR`
  - simple in-memory circuit breaker in adapter
- USPS path details are isolated in `src/usps/usps.client.ts`, making endpoint path swaps localized.

## Census Integration Notes
- Endpoint: `GET /geocoder/locations/onelineaddress`
- Params: `address`, `benchmark` (default `Public_AR_Current`), `format=json`
- Matching behavior:
  - No matches -> warning `No match found`
  - Multiple matches -> warning `Multiple matches found; first returned`
- Config:
  - `CENSUS_API_BASE_URL`
  - `CENSUS_BENCHMARK`
  - `CENSUS_HTTP_TIMEOUT_MS`

## Configuration
`.env.example` includes:
- `NODE_ENV`
- `PORT`
- `APP_VERSION`
- `REDIS_URL`
- `ADDRESS_PROVIDER`
- `USPS_API_BASE_URL`
- `USPS_CLIENT_ID`
- `USPS_CLIENT_SECRET`
- `USPS_OAUTH_TOKEN_URL`
- `USPS_TOKEN_BUFFER_SECONDS`
- `CENSUS_API_BASE_URL`
- `CENSUS_BENCHMARK`
- `CENSUS_HTTP_TIMEOUT_MS`
- `CACHE_TTL_VALID_SECONDS`
- `CACHE_TTL_UNVERIFIABLE_SECONDS`
- `LOCK_TTL_SECONDS`
- `LOCK_POLL_INTERVAL_MS`
- `LOCK_POLL_TIMEOUT_MS`
- `IDEMPOTENCY_TTL_SECONDS`
- `RATE_LIMIT_API_IP_POINTS`
- `RATE_LIMIT_API_IP_DURATION_SECONDS`
- `RATE_LIMIT_API_CLIENT_POINTS`
- `RATE_LIMIT_API_CLIENT_DURATION_SECONDS`
- `RATE_LIMIT_USPS_GLOBAL_POINTS`
- `RATE_LIMIT_USPS_GLOBAL_DURATION_SECONDS`
- `RATE_LIMIT_USPS_IP_POINTS`
- `RATE_LIMIT_USPS_IP_DURATION_SECONDS`
- `RATE_LIMIT_CENSUS_GLOBAL_POINTS`
- `RATE_LIMIT_CENSUS_GLOBAL_DURATION_SECONDS`
- `RATE_LIMIT_CENSUS_IP_POINTS`
- `RATE_LIMIT_CENSUS_IP_DURATION_SECONDS`
- `USPS_HTTP_TIMEOUT_MS`
- `USPS_HTTP_RETRY_COUNT`
- `USPS_HTTP_RETRY_BASE_DELAY_MS`

## Running Locally

### Prerequisites
- Node.js `20.x` (LTS) and `npm`
- Redis `7.x` (host-installed or containerized)
- Docker Desktop (optional, only for Docker-based workflows)

### 1) Create local environment file
```bash
cp .env.example .env
```

Set provider mode in `.env`:
- `ADDRESS_PROVIDER=census`: local development without USPS credentials
- `ADDRESS_PROVIDER=auto`: USPS first, fallback to Census when USPS is unavailable/misconfigured
- `ADDRESS_PROVIDER=usps`: USPS only (no fallback)

### 2) Docker workflow (app + redis in containers)
Recommended when you want a one-command stack:

```bash
docker compose up --build
```

Notes:
- API URL: `http://localhost:3000`
- Swagger: `http://localhost:3000/api-docs`
- Containerized app always uses `REDIS_URL=redis://redis:6379`
- Stop stack with `docker compose down`

### 3) Non-Docker workflow (app on host + Redis on host)
Start Redis first (example commands):

```bash
redis-server
```

or:

```bash
brew services start redis
```

Then set in `.env`:
- `REDIS_URL=redis://localhost:6379`

Run the app:

```bash
npm install
npm run start:dev
```

### 4) Hybrid workflow (Redis in Docker, app on host)
Start only Redis in Docker:

```bash
docker compose up -d redis
```

Set in `.env`:
- `REDIS_URL=redis://localhost:6379`

Run API on host:

```bash
npm run start:dev
```

### Quick Smoke Check
```bash
curl -s "http://localhost:3000/health" | jq
curl -I "http://localhost:3000/api-docs"
```

More request scenarios are documented in `docs/manual-test-requests.md`.

### Troubleshooting
- `USPS_UPSTREAM_ERROR` while expecting Census mode:
  - verify `.env` has `ADDRESS_PROVIDER=census`
  - restart the app after env changes
- Immediate `429` while load testing:
  - use unique addresses to avoid cache short-circuiting in rate-limit tests
- Idempotency replay not visible:
  - reuse the same `Idempotency-Key` and same `X-Client-Id`
  - use a payload not already cached by the address cache
- `DEPENDENCY_UNAVAILABLE` from Redis:
  - confirm Redis is reachable and `REDIS_URL` matches your run mode (host vs container)

## Testing
```bash
npm run lint
npm run test
npm run test:unit
npm run test:integration
npm run test:cov
npm run load:test:latency
npm run load:test:rate-limit
```

Coverage thresholds are enforced globally at >=85% lines/branches/functions/statements.
Manual curl smoke tests: `docs/manual-test-requests.md`.
Load test artifacts and budgets: `docs/load-testing.md`.

## Tradeoffs and Future Improvements
- USPS response mapping is defensive due potential contract variance; a dedicated USPS schema package would improve strictness.
- Circuit breaker is intentionally small; could be replaced with a distributed/shared breaker if needed.
- Production metrics pipeline (OpenTelemetry/Prometheus + dashboards) remains future work; current baseline is an internal in-memory snapshot endpoint.
- Per-route and per-client dynamic throttling could be externalized to config service at runtime.

## ADRs
- `docs/adr/0001-stack.md`
- `docs/adr/0002-caching.md`
- `docs/adr/0003-rate-limiting.md`
- `docs/adr/0004-error-handling.md`
- `docs/adr/0005-provider-fallback.md`

## Tools Used
- TypeScript + Node.js 20
- NestJS
- Redis (`ioredis`)
- Axios
- `rate-limiter-flexible`
- `class-validator` + `class-transformer`
- Swagger (`@nestjs/swagger`)
- Logging (`nestjs-pino`, `pino`)
- Testing (`Jest`, `Supertest`, `nock`)
- Docker + Docker Compose
- ESLint + Prettier
- GitHub Actions (CI)

## AI Assistance
- ChatGPT was used to draft Markdown documentation artifacts, including ADR files under `docs/adr/` and other `.md` docs.

## Production Readiness Checklist
- [x] POST /validate-address implemented with exact contract and semantics
- [x] RequestId correlation (X-Request-Id supported) + returned in header and body
- [x] USPS OAuth + token caching implemented
- [x] Redis caching with versioned keys + TTL policy + negative caching implemented
- [x] Stampede lock with poll + DEPENDENCY_BUSY behavior implemented
- [x] Idempotency-Key replay implemented
- [x] Multi-tier rate limiting implemented + headers + Retry-After
- [x] Swagger UI at /api-docs with schemas + examples + error docs
- [x] /health implemented (redis up/down) and fail-closed behavior
- [x] Dockerfile + docker-compose working
- [x] Jest unit tests co-located + coverage thresholds enforced
- [x] Integration tests using Supertest + nock
- [x] GitHub Actions CI runs lint + test:cov
- [x] README complete + ADRs written
- [x] No secrets committed (.env.example only)
- [x] Explicit load-test artifacts plus latency/error budgets
- [x] Separate Census upstream limiter configuration for finer traffic control
- [x] Internal metrics baseline (`/internal/metrics` + SLO summary logs)
- [ ] Metrics/tracing pipeline (OpenTelemetry/Prometheus) and SLO-style dashboards
- [ ] Distributed/persisted circuit-breaker state (currently process-local)
