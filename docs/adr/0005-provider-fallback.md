# ADR 0005: Provider Abstraction and Census Fallback

## Status
Accepted

## Context
The API must keep USPS as the authoritative verification source while improving local developer experience and resiliency when USPS is unavailable or not configured.

Before this ADR, the orchestration path was USPS-only. That made local testing dependent on USPS credentials and made upstream outage behavior binary.

## Decision
Introduce a provider abstraction (`IAddressValidationProvider`) with a unified result contract and implement two providers:
- USPS provider (`UspsClient`) as authoritative verifier.
- Census provider (`CensusClient`) as fallback/matching provider.

Add `ADDRESS_PROVIDER` configuration with three modes:
- `usps`: USPS only (no fallback).
- `census`: Census only.
- `auto` (default): USPS first; fallback to Census on USPS misconfiguration, upstream failure/timeout, or circuit-open state.

Expose provider origin in API responses via `source: "USPS" | "CENSUS"`.

## Consequences
### Positive
- Local testing can run without USPS credentials (`ADDRESS_PROVIDER=census`).
- Production resiliency improves in `auto` mode.
- Provider details are isolated behind DI-friendly interfaces and are easier to swap.

### Tradeoffs
- `deliverable=true` has provider-dependent semantics:
  - USPS means USPS database deliverability.
  - Census means address match only.
- Documentation and warnings must clarify semantic differences to avoid misinterpretation.

### Mitigations
- Response includes `source`.
- Census results include warning: `Census match is not USPS deliverability verification.`
- README explicitly states USPS remains the compliance/authoritative verification path.
