# ADR 0004: Consistent Error Model and HTTP Mapping

## Status
Accepted

## Context
The assignment requires one consistent error schema across validation, rate limit, dependency, and upstream failures.

## Decision
Use a global exception filter and typed app exceptions. Standard response schema:

```json
{
  "errorCode": "VALIDATION_ERROR|RATE_LIMITED|USPS_UPSTREAM_ERROR|DEPENDENCY_UNAVAILABLE|DEPENDENCY_BUSY",
  "message": "string",
  "details": {},
  "requestId": "uuid",
  "timestamp": "ISO-8601"
}
```

Mappings:
- `400` -> `VALIDATION_ERROR`
- `429` -> `RATE_LIMITED`
- `502` -> `USPS_UPSTREAM_ERROR`
- `503` -> `DEPENDENCY_UNAVAILABLE` or `DEPENDENCY_BUSY`

## Consequences
Positive:
- Predictable API contract for clients and observability.
- Request correlation always present via `requestId`.
- Easy to extend with new details while preserving stable top-level shape.

Negative:
- Requires explicit mapping discipline in all service layers.
