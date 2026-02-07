# ADR 0001: Core Stack Selection

## Status
Accepted

## Context
The assignment requires a production-like backend with strict typing, robust testing, structured observability, Swagger docs, and strong modularity.

## Decision
Use:
- NestJS + TypeScript for modular architecture, DI, validation, and OpenAPI support.
- Redis + ioredis for low-latency shared state (cache, locks, idempotency, token storage, and rate limiting).
- Jest + Supertest + nock for isolated unit tests and deterministic integration tests.
- nestjs-pino for structured JSON logs with request correlation.

## Consequences
Positive:
- Strong separation of concerns with testable providers.
- Consistent API validation/error behavior via Nest pipelines and filters.
- High confidence delivery via coverage thresholds and CI.

Negative:
- More framework ceremony than minimal Express/Fastify apps.
- Redis dependency is hard-required in request flow (intentional fail-closed behavior).
